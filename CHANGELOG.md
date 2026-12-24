# Changelog

This changelog records user-visible Ratspeak changes and release-engineering
changes that materially affect how an artifact is reproduced.

## [Unreleased]

## [2.0.3]

### Added

- On a phone without Ratspeak Core, messages, attachments, contacts, identity keys, and recovery phrases are encrypted. Data you already have is encrypted once, the first time this version starts.
- If a restored backup or a new device brings your data without its key, your recovery phrase, a Ratspeak backup, or an identity key opens it.
- On iPhone, Ratspeak Core can keep a copy of the key in iCloud Keychain, so a new iPhone restored from a backup opens your data by itself. It’s off until you turn it on.
- Without Ratspeak Core, Profile shows your recovery phrase.
- One passcode locks both apps, if you want one, and Face ID, Touch ID, or your fingerprint opens them. After a restart, type it once.
- On iPhone, Ratspeak is in the share sheet: share a photo, a link, text, or a file, then tap who gets it.
- On Android, you can share any file to Ratspeak, not only photos and text.

### Fixed and improved

- Sharing to Ratspeak on Android asks who it's for right away, and one tap opens their chat with it ready to send.
- Conversations open with the keyboard down on phones, so the latest message is in view.
- Large photos, up to 48 megapixels, and panoramas send as photos.
- An empty Messages list shows right away.
- Channels has the same background as Messages on phones.
- On phones, short notices appear at the top and never cover a sheet.
- Agreeing to the policies takes one checkbox, and what you agreed to in Ratspeak Core isn’t asked again.
- The welcome tour is shorter: connect, then add someone you know by showing or scanning a code. Settings › General › Take the tour shows it again.

### Build and compatibility

- Built with Ratspeak Core 1.0.3.

## [2.0.2]

### Fixed and improved

- Moving from Ratspeak 1.1 is clearer and more reliable.

### Build and compatibility

- Built with Ratspeak Core 1.0.2.

## [2.0.1]

If you use Ratspeak for sensitive or vital information, please take the time to understand the new architecture: your network is now managed entirely in the Ratspeak Core app, and Ratspeak, the messenger, is a companion app alongside it. This is a huge change, but it allows a more expansive application layer in the long run. [How Ratspeak Core works](https://docs.ratspeak.org/docs/ratspeak-core/overview)

### Added

- Ratspeak now comes as two apps: Ratspeak for your messages, and Ratspeak Core for your network, identities, and backups. Ratspeak Core keeps you reachable while Ratspeak is closed.
- Your messages, contacts, and identities come along in place. Ratspeak Core moves them once, after saving a copy it keeps for 7 days, and changes nothing if the move can't finish.
- Calls ring like phone calls: on the iPhone's call screen when Ratspeak isn't open, and over the lock screen on Android. A missed call names the caller, with Call back and Message.
- On a phone, a call fills the screen, with Mute, Speaker or your headset, and Message.
- Settings › Notifications › Previews chooses what an alert shows: no name (the default), the sender's name, or the name and message. Hide callers keeps names off call alerts.
- Channels alert you when someone @-mentions you. Turn on Notify for all messages in a room to hear every post.
- Conversation backgrounds (Polka dots, Radio, and Ratspeak), solid sent bubbles, and four new themes: Funhouse, Burrow, Broadsheet, and Delft.
- With Ratspeak Core turned off, Continue anyway lets you read and write, and messages send once it's back on.
- On a computer, Ratspeak starts in the background when you sign in. Turn it off in Settings › General › Start at login.

### Fixed and improved

- Moving your data to Ratspeak Core on Android is more reliable, including profiles with several identities or years of history.
- Saving a QR image and the first launch on macOS work as expected.
- A photo you send shows sharp right away and opens at full size.
- Buttons and rows respond on the first tap, and swiping back on iPhone keeps the tab bar and title in place.

### Build and compatibility

- Needs Ratspeak Core 1.0.1 or newer.
- Works with Reticulum 1.6.2 and LXMF 1.3.2.
- Android 9 or newer, iOS 17 or newer, macOS 13 or newer, and Windows 10 or 11.
- Linux: Ubuntu 22.04, Debian 12, a current Fedora, or newer. RHEL 9 and its rebuilds lack the WebKitGTK it needs. The AppImage needs FUSE 3 (`fusermount3`).
- On Android, get Ratspeak Core from its releases, https://github.com/ratspeak/ratspeak-core/releases, until it's on Google Play.
- On Windows, SmartScreen may ask before the first run: choose More info, then Run anyway.

### Known issues

- Quit Ratspeak 1.1 before opening Ratspeak 2. Ratspeak Core waits for it, then carries on.
- Ratspeak 1.x can't open your updated data, so don't reinstall it afterwards.

## [2.0.0]

If you use Ratspeak for sensitive or vital information, please take the time to understand the new architecture: your network is now managed entirely in the Ratspeak Core app, and Ratspeak, the messenger, is a companion app alongside it. This is a huge change, but it allows a more expansive application layer in the long run. [How Ratspeak Core works](https://docs.ratspeak.org/docs/ratspeak-core/overview)

### Added

- Ratspeak now comes as two apps: Ratspeak for your messages, and Ratspeak Core for your network, identities, and backups. Ratspeak Core keeps you reachable while Ratspeak is closed.
- Your messages, contacts, and identities come along in place. Ratspeak Core moves them once, after saving a copy it keeps for 7 days, and changes nothing if the move can't finish.
- Calls ring like phone calls: on the iPhone's call screen when Ratspeak isn't open, and over the lock screen on Android. A missed call names the caller, with Call back and Message.
- On a phone, a call fills the screen, with Mute, Speaker or your headset, and Message.
- Settings › Notifications › Previews chooses what an alert shows: no name (the default), the sender's name, or the name and message. Hide callers keeps names off call alerts.
- Channels alert you when someone @-mentions you. Turn on Notify for all messages in a room to hear every post.
- Conversation backgrounds (Polka dots, Radio, and Ratspeak), solid sent bubbles, and four new themes: Funhouse, Burrow, Broadsheet, and Delft.
- With Ratspeak Core turned off, Continue anyway lets you read and write, and messages send once it's back on.
- On a computer, Ratspeak starts in the background when you sign in. Turn it off in Settings › General › Start at login.

### Fixed and improved

- A photo you send shows sharp right away and opens at full size.
- Buttons and rows respond on the first tap, and swiping back on iPhone keeps the tab bar and title in place.

### Build and compatibility

- Works with Reticulum 1.6.2 and LXMF 1.3.2.
- Android 9 or newer, iOS 17 or newer, macOS 13 or newer, and Windows 10 or 11.
- Linux: Ubuntu 22.04, Debian 12, a current Fedora, or newer. RHEL 9 and its rebuilds lack the WebKitGTK it needs. The AppImage needs FUSE 3 (`fusermount3`).
- On Android, get Ratspeak Core from its releases, https://github.com/ratspeak/ratspeak-core/releases, until it's on Google Play.
- On Windows, SmartScreen may ask before the first run: choose More info, then Run anyway.

### Known issues

- Quit Ratspeak 1.1 before opening Ratspeak 2. Ratspeak Core waits for it, then carries on.
- Ratspeak 1.x can't open your updated data, so don't reinstall it afterwards.

## [1.1.1] - 2026-11-17

### Added

- **Message titles**: turn on Message titles in Settings › General to give a message a bold title line. A message that arrives with a title shows it above the text.
- **Mute a conversation**: hold a conversation, or right-click it on a computer, for Mute and Delete…. A muted conversation's messages still arrive, without notifications, and leave the unread count. Swiping a conversation no longer deletes it.
- **Shut down**: at the bottom of Settings, Shut down stops all network and Ratspeak services and closes the app, Android's background service included. Not on iPhone or iPad.
- **Radio battery**: a radio that reports its battery shows its level in Network › Radio and beside its name in its details. It's red at 20% or less, orange to 49%, and green above, with a bolt while charging.
- **Tray icon** (Linux): turn the tray icon off in Settings › General › Window. With it off, closing the window quits.
- **A clearer network map**: with many connections, the map names each one and folds the rest into +N, and tapping any bubble opens that kind's card. Host shows on phones once you set one up.

### Fixed and improved

- Ratspeak works with Reticulum 1.6.1 and LXMF 1.3.1. Your announces and path requests are always stamped, so nodes that require stamps pass them on.
- Your announce stamp is made while you set up, or as the app opens after updating, and the start screen shows it as its own step. An announce sent before it's ready goes out when it is.
- Names and statuses reach you even when busy servers hold back announces, a first message from someone new soon shows their name, and an older announce heard late no longer undoes a newer name or status.
- A message to someone with no known route asks the network three times, spaced so servers can answer, instead of every few seconds.
- A server that knows the way to someone but can't read the details no longer sets off a network-wide search, and bursts of requests no longer crowd out real ones.
- Game moves no longer stay on Sending move or show as not delivered once they're delivered, and moves show in Activity.
- Ratspeak announces about once an hour by default, at a slightly varied time, and starting the app no longer announces when Auto-announce is off.
- Network's cards say Off, or On with what they're connected to, and turning one on opens it. A radio that can't start, such as a USB radio that isn't plugged in, says why on its row.
- Local Network no longer lists confusing "wlan0 peer" rows, and turning one off no longer turns Local Network off. Discover servers is switched on and off only in Network.
- Joining a server no longer spins forever: after 30 seconds the row says why it couldn't connect and offers Retry. Joining Diamond first shows its stricter limits.
- Bluetooth: with Relay for other devices on, phones connected over Bluetooth can reach people this device hasn't heard yet. On Android, a peer that drops no longer stays listed as connected and a busy moment no longer drops the link, and Linux finds a Bluetooth adapter that turns on after Ratspeak starts.
- Activity shows the newest event at the top and holds still while you read, and a message's details say which kind of connection it used. Peers reached through a named internet connection show Internet again.
- On iPhone, holding Send or opening Attach shows every option above the keyboard.
- The QR scanner reads codes live with the camera on iPhone, iPad, Mac, and Linux, not only from a chosen photo.
- On Linux, clicking the tray icon opens Ratspeak, and Ratspeak no longer prints a libayatana-appindicator warning.
- Adding a contact or starting a message with someone's identity hash, rather than their LXMF address, uses their LXMF address when Ratspeak has heard them.
- A quick tap after sending no longer starts a voice recording.
- On a phone, the first flick back up after scrolling to the end of Messages or Contacts scrolls, instead of needing a second try.
- On a phone, Games fits all three games on the first screen with whole-board chess previews.
- On a computer, switching windows no longer saves network state or delays message timeouts, and Ratspeak does less work when minimized or in the tray.
- The Android app is about 5 MB smaller: its start-up code is built once instead of three times.
- Busy servers no longer show as problems in Activity: it notes when Ratspeak paces new announces from a server, and when that ends.
- A server whose reply fails verification is reconnected after 30 seconds, 2 minutes, then every 10 minutes, and its row says why. A server you blocked stays off.
- Apps that use Ratspeak as their shared instance stay reachable: the paths to their addresses no longer drop out.
- Chess boards have a dark square at a1, as a real board does.
- On a phone, the strip behind the status bar matches the screen below it.
- Home no longer lists Local Network's devices as separate connections, and Local Network no longer shows Connecting… while it hears peers.

## [1.1.0] - 2026-11-15

### Added

- **A refreshed design**: buttons, lists, search, switches, and dialogs look and work the same everywhere, on desktop and phone, in every theme. Any address in the app can be copied in full with one tap.
- **Network at a glance**: the Network tab maps your connections, with every way to connect in one Connectivity panel. Pause all stops them at once, and Resume all brings the same ones back.
- **Activity**: a new tab shows what Ratspeak is doing on the network and explains problems in plain words.
- **Contacts and Identity**: on desktop, a contact opens beside the list. Your identities have their own page, with your recovery phrase, PIN, and export in one place.
- **Games home**: see the games waiting on your move, start a new game, or play again with someone you've played before.
- **Keep trying to send**: a message that can't be sent now waits, marked with an hourglass, and Ratspeak tries again for up to 24 hours. It goes when the recipient is heard, when your network or Offline Inbox is back, or when you choose Try now from its menu. Stop trying ends it. On by default; turn it off in Settings › General.
- **Discovered connections**: turn on Discover servers in Network to see the servers and radios others publish, and connect to one or use its radio settings. Join automatically keeps a number of them connected, and Accept from can limit both to publishers you trust.
- **Auto-connect to unknown implementations**: in Settings › Network › Discovery, let Join automatically also join servers running other software. It's off by default, so only servers running Python Reticulum 1.5.7 or later or rsReticulum 1.5.0 or later are joined.
- **Network stamps**: in Settings › Network › Network stamps, stamp your announces and path requests so nodes that require stamps pass them on, and require stamps from others. Both are off by default, and requiring stamps means nodes on older software aren't heard.
- **Link MTU discovery**: transfers over fast links use larger packets and finish sooner. On by default; turn it off in Settings › Network › Links.
- **More public servers**: Network's Internet list has six more community servers under Unofficial.
- **Paste a QR code**: the contact QR scanner's Paste button reads a copied QR image or contact link.

### Fixed and improved

- Ratspeak works with Reticulum 1.6.0, LXMF 1.3.0, and LXST 0.6.0, including nodes and contacts that ask for stamps.
- Ratspeak starts faster when a server can't be reached, and a message sent while messaging starts waits instead of failing. If messaging stops on an error, it now restarts on its own.
- Messages to one person that had to wait arrive in the order you sent them, and an Offline Inbox message sent while your inbox is out of reach waits instead of being refused.
- Delivery marks now show inside a conversation only, not in the conversation list.
- A message to your own address stays on this device as a note, and deleting that conversation no longer deletes all your other messages.
- With Relay for other devices on, a public server saved as a Backbone connection now counts toward the one-public-server limit.
- Settings use plain names, and the docs at docs.ratspeak.org still give the technical terms for anyone building on Ratspeak or running their own nodes: Relay for other devices is Reticulum's transport mode, and Offline Inbox is an LXMF propagation node.
- A call no longer ends when a setup packet is lost, and damaged voice packets are skipped. On Android, recording voice messages and making calls work again.
- Peer and contact panels keep Message, Call, and the contact actions in reach, with the technical details under Details and a dot for whether they've been heard recently. The sidebar groups chats, people, and this device.
- Peers you haven't heard from in a day are cleared, so the list and Ratspeak's storage stay small on busy networks. Contacts and anyone you've messaged or played a game with always stay.
- Messages to someone you've written to before keep using their newest encryption key, even when they haven't announced for a while.
- On Android, tapping into a message no longer makes the screen jump around for a second or more before you can type, and closing the keyboard no longer freezes the app.
- In Channels, the first screen follows your network and says what to do next, and Reconnect rejoins the hub you were on.

### Build and compatibility

- Bluetooth Peer uses new Bluetooth identifiers, so 1.1.0 doesn't find devices on 1.0.44 or earlier over Bluetooth Peer until both update. Bluetooth RNodes aren't affected.
- 1.1.0 updates how messages are stored and moves network data to new files. Ratspeak 1.0.44 and earlier can't open data used by 1.1.0, so back up your data first if you may need to go back.
- An identity you never named, shown as !Ratspeak.org- and six characters, gets a name like Leaping Frog when you update, and new identities without a name get one too. Rename yours any time on the Identity page.

## [1.0.44] - 2026-11-09

### Added

- **Retry**: resend a message that wasn't delivered, or that you cancelled, from its menu by Auto, Opportunistic, Direct, or Offline Inbox. The same message goes again, so it's never duplicated.
- **Show in Activity**: see why a message wasn't delivered, from its menu.

### Fixed and improved

- One check means sent, two mean delivered, and a red ! means not delivered.
- Messages still sending now survive a restart, and late delivery confirmations are no longer missed.
- Messages fall back to your Offline Inbox more reliably on slow links.
- Offline Inbox nodes you've heard stay listed after a restart.
- The Offline Inbox card shows whether your inbox is working and when it last checked.
- Activity is on by default and names why a message wasn't delivered. Trace switches back to Normal after 10 minutes.
- Ratspeak runs more smoothly on busy networks.
- A message that fails in another chat shows a notice, and deleting a chat stops its pending sends.
- Ratspeak fits screens down to 640×480.
- The YubiKey wizard names firmware older than 5.7.0 instead of saying no key was found.
- Clear Announces is now Clear Peers.
- The Rejected icon shows again.

### Build and compatibility

- To keep unsent messages across restarts, 1.0.44 updates how messages are stored. Ratspeak 1.0.43 and earlier can't read the updated storage after updating, so backup data if important.

## [1.0.43] - 2026-11-09

### Added

- **Close button choice on Windows**: closing the window now asks whether to quit Ratspeak or keep it running in the system tray. Tick Don't ask again to keep your answer, and change it later in Settings › System › Close Button.

### Fixed and improved

- USB RNodes on nRF52 boards, such as the Heltec T114 and T096, now connect on Windows instead of staying at Initializing.
- A newly added RNode now appears in the Radio list right away, while the radio is still starting.
- On iOS, `lxm://` paper message links open Ratspeak.

## [1.0.42] - 2026-11-08

### Added

- **rsNode Repeaters**: manage a node by messaging it. Its conversation shows an rsNode badge, a command bar, and a status card, and dropping or choosing a `.rsota` file there updates its firmware.
- Contact cards now use the RSCP2 format, which can mark a device. Cards from earlier releases still import, but Ratspeak 1.0.41 and earlier cannot read new cards.
- Contact QR codes have a Legacy format for Columba and other Reticulum apps, and the scanner reads their `lxma://` codes.

### Fixed and improved

- USB RNodes with a CP2102 serial chip, such as the Heltec V3, now connect on Android.

### Build and compatibility

- License: Ratspeak moves from AGPL-3.0-or-later to the Reticulum License. The bundled rsReticulum and rsLXMF carry Mark Qvist's copyright under that license, and voice uses rsLXST under his separate non-commercial LXST license. The notices ship in NOTICE and in the app under About → Licenses.

## [1.0.41] - 2026-11-05

### Added

- **Conversation threads**: start more than one conversation with the same contact from the chat's dropdown menu. They use the LXMF thread field.
- Paper messages: hold Send and choose Paper to turn a message into an encrypted QR code and `lxm://` link. Decoding will be improved over time, but to manually decode, turn on Settings › General › Paper messages, then use the new message button.

### Fixed and improved

- **Significant battery improvements in idle**: Ratspeak's background wakes/s dropped by about 95%.
- Pasting a screenshot into a message on Linux now attaches it.
- The contact QR scanner can now use the camera on Linux.
- On Wayland, changing Window Decorations now says it applies after a restart.
- New installs now start with the Nord theme, as intended in 1.0.39.
- iPhone Duo: Ratspeak fills both displays edge to edge, with controls kept clear of the side status bar.
- On iPad and iPhone Duo, the sidebar no longer shows a Home item that opened Peers, and no longer sits under the status bar.

### Build and compatibility

- Updated the Tauri runtime to 2.12. Source builds require Rust 1.90 or later.
- The iOS app builds with Xcode 27.2 and requires iOS 15 or later.


## [1.0.40] - 2026-11-03

### Fixed and improved

- Fixed the Linux AppImage opening a blank window with recent Mesa graphics drivers, such as on Arch and Fedora 44.
- The Linux AppImage now runs natively on Wayland, including niri without Xwayland.
- Fixed voice messages not playing in the Linux app, and ringtones not playing in the AppImage.
- The Linux AppImage now works with `firejail --appimage`.

### Build and compatibility

- Built with Tauri CLI 2.12.4. The Linux AppImage now includes its media libraries and is about 10 MB larger.

## [1.0.39] - 2026-11-03

### Fixed and improved

- Nord is now the default theme.
- Updated branding and installer assets.

## [1.0.38] - 2026-11-02

### Fixed and improved

- Fixed ESP32 Bluetooth RNodes still getting stuck on "Initializing RNode" on some older Android versions. If not I quit.

## [1.0.37] - 2026-11-01

### Fixed and improved

- Fixed ESP32 Bluetooth RNodes (such as the Heltec V3 and V4) getting stuck on "Initializing RNode" on older Android versions.
- Ratspeak now asks for your RNode's pairing PIN itself, instead of Android's pairing dialog.
- Bluetooth RNodes that stop answering now reconnect on their own.
- Radios now say why they didn't connect, such as a wrong PIN, pairing timeout, or a radio that isn't answering.
- Bluetooth RNodes can now be paused while they reconnect, so you can add another radio.
- Fixed the Linux `.deb` and `.rpm` packages not starting on some systems, such as a Raspberry Pi.
- On Linux desktops without a tray, Ratspeak now runs without a tray icon, and closing the window quits.

## [1.0.36] - 2026-10-30

### Added

- Added Markdown support to messages: bold, italic, strikethrough, code, links, headings, lists, quotes and code blocks.
- Added spoilers: put text between two bars on each side, like `||this||`. Or use `>!` and/or `!<`
- Added deleting messages: select one or multiple messages to delete.
- Added outbound URL security warning.
- Added markdown hotkey shortcuts on desktop: Cmd or Ctrl with B, I or E formats the selected text.
- Added changelog viewing to the in-app "Check For Updates" feature.

### Fixed and improved

- Text across the app is larger and easier to read. Again.
- The message reaction menu now opens beside the message and got a design uplift.
- Links in messages are easier to read.
- Locked zoom in the app outside of enlarged photos.

## [1.0.35] - 2026-10-26

### Added

- Added Auto-Lock for passcode-protected identities.
- Added a setting for how much notifications show.

### Fixed and improved

- Improved Bluetooth on Android: radios reconnect faster and show why they can't connect.
- Fixed pairing a radio again after removing it from Android's Bluetooth settings.
- Radios that reject a setting now say which one.
- Improved identity switching, so messages and contacts always stay with the right identity.
- Showing your recovery phrase or exporting a key now asks for your PIN, and copied phrases clear after a minute.
- Fixed a file name bug when exporting on desktop.
- Fixed recovery phrases not being saved in rare cases.
- Improved compatibility with the latest Python Reticulum and LXMF.
- Fixed downloading messages from propagation nodes that hold many messages.
- Fixed game boards being cut off on phones; games now open full screen.
- Made captured chess pieces and game results easier to see.

### Build and compatibility

- Linux: USB radios are now available only to the signed-in user. The rule is now `70-ratspeak.rules`; delete any old `99-ratspeak.rules` you copied by hand.

## [1.0.34] - 2026-10-10

### Added

- Added voice messages for compatible handhelds, with the recording format selected automatically.
- Added Codec2 support for compatible low-bandwidth voice calls.

### Fixed and improved

- Improved Windows Bluetooth discovery and reconnection, including saved devices missing from scan results.
- Fixed Android Bluetooth cleanup when permissions are revoked.
- Kept recorded clips available for retry and prevented duplicate voice messages after an uncertain send result.
- Improved recording limits, voice controls, and handling when leaving a chat or changing identities.
- Removed legacy text fallbacks for message reactions.

### Build and compatibility

- Source builds require Rust 1.89 or later.
- Compact recordings are limited to 15 seconds. Receive the handheld's announce before recording so the app can select its compatible format.

### Known issue

- Some attachments sent to NomadNet may appear delivered without being saved by the receiver due to an upstream Python Reticulum issue.

## [1.0.33] - 2026-09-24

### Fixed and improved

- Fixed “Attachment chunk is too large” errors when sending large files or photos.
- Kept automatically prepared photos within their size limit while preserving manual size choices.
- Fixed attachment replacement and cancellation, long or Unicode filenames, and simultaneous large-image previews.
- Improved Bluetooth Peer transfers and prevented timeouts while data is still moving.
- Corrected file transfer progress and reduced repetitive Activity entries.
- Prevented chats from jumping when images load, and kept recent messages visible when the iPhone keyboard opens.
- Removed stale startup warnings after a radio interface is removed or paused.
- Improved first-message delivery to handhelds and selected compression based on the receiving peer’s capabilities.
- Improved discovery on busy or slow connections, reducing the need for manual announces.

### Known issue

- Some attachments sent to NomadNet may appear delivered without being saved by the receiver due to an upstream Python Reticulum issue.


## [1.0.32] - 2026-09-19

### Added

- Added Android system sharing for text, links and single photos, with recent-chat
  and contact selection, photo sizing, protected drafts, and an explicit Send action.
- Added Developer Mode network settings for choosing a Ratspeak-managed stack
  or an authenticated existing local Reticulum instance.

### Fixed

- Prevented telemetry-only LXMF updates from creating empty chat messages,
  unread counts or notifications; preserved title-only messages and made
  unavailable attachments explicit.
- Fixed Windows System color mode so it follows operating-system changes
  without remaining locked to the previous Light or Dark choice.
- Refined mobile composer alignment, Network Ownership controls, Bluetooth
  progress sheets, and dismissible radio startup warnings.
- Simplified share recipient selection and dismissed the keyboard before
  photo sizing.
- Corrected same-radio relaying, bounded discovery retries and slow-link timing.
  Failed-route recovery preserves freshly learned local routes and supports
  bounded authenticated recovery through an existing Python stack. Legacy
  Python owners reset by destination; this is not an atomic remote-route check.
- Separated local send-capacity waits from delivery-proof timeouts, allowing
  failed Links and stalled attachments to release following messages for retry
  while healthy slow transfers retain their protocol-owned windows.
- Kept cancellation and delayed completion tied to their original messages,
  and retained attachment memory reservations through inbound processing.
  Cancellation cannot recall bytes already accepted by a driver.
- Corrected Android USB radio readiness and late write-completion accounting
  during reconnects.
- Corrected propagation-node discovery metadata and preserved stored offline
  messages across node restarts, including compatible recovery of older
  unstamped storage.
- Improved voice-preview startup, duration and recovery handling, preserved paused
  seeking, and bounded playback cleanup before retries or recording.
- Retained the Android runtime across task removal and Activity recreation,
  while fencing stale native callbacks and preserving explicit-stop behavior.
- Prevented stale search, conversation and contact results from replacing newer
  navigation or identity state; improved tablet typing, pickers and keyboard access.
- Protected network credentials and ownership transitions, and prevented delayed
  access imports from overwriting manually edited settings.

### Build

- Enforced the pinned Android NDK, release JNI boundaries and 16 KiB native
  packaging alignment; excluded dashboard test scripts from embedded assets.
- Added exact dependency-set source reconstruction and packaging guidance for
  reproducible downstream builds.
- Aligned networking dependencies across standalone core and packaged builds,
  including corrected Windows socket ownership and Wine compatibility.

### Known limitations

- Known interoperability limitation: some attachment transfers to NomadNet can
  appear delivered without being stored by the receiver due to an upstream
  Python Reticulum completion-state defect.

## [1.0.31] - 2026-08-26

### Fixed

- Prevented app-managed shared Reticulum instances on Linux and Android from
  colliding with other local instances that use a different port, while
  preserving explicit operator configurations.
- Restored mobile keyboard avoidance across Direct Messages, Channels, and
  input sheets, and made first-run setup dismiss the keyboard after submission.
- Enabled iOS notification sounds when permitted by the user's device settings.
- Hardened voice messages across Android versions, including short or silent
  recordings, first-time microphone permission, review and discard ownership,
  correct re-recorded previews, and visible waveform playback progress.
- Aligned Channel receive-window handling with Reticulum 1.4.2 so far-future
  packets are rejected until a retransmission enters the valid window.

## [1.0.30] - 2026-08-24

### Fixed

- Restored mobile message actions on text, links, and media while keeping
  deliberate native text selection available from an elevated message, and
  improved the corresponding desktop mouse and keyboard interactions.
- Made previously paired Bluetooth RNodes advertise automatically after a
  power cycle and reconnect without requiring pairing mode again.
- Made Android RNode recovery show accurate waiting, connecting, initializing,
  and connected states without replacing an active retry, and fixed the
  pairing sheet jumping when the system PIN prompt closes.

## [1.0.29] - 2026-08-21

### Fixed

- Qualified and fixed Bluetooth RNode support on iOS and Android for Heltec
  V3/V4 and LilyGO T114/T-Echo, including fresh pairing, adapter toggles,
  walking out of range, automatic reconnect, and queued-message recovery.
- Made RNode readiness reflect the completed hardware handshake immediately,
  prevented traffic loss across reconnect generations, and used each device's
  advertised four-character identifier in its default interface name.
- Made manual and interface-online announces coalesce into one prompt queue
  operation, report actual interface acceptance, and remain responsive during
  background maintenance.
- Moved LXMF identity, ratchet, and router persistence off the protocol lock
  and made pruning incremental, durable, and safe under concurrent activity.
- Aligned LXMF first-hop establishment timing with Reticulum so slower radio
  links are not failed prematurely.
- Clarified pending-message cancellation as stopping local retries without
  promising that a copy already handed to the network can be recalled.
- Enabled native selection and copying of sent and received message text, and
  applied the same desktop typing-assistance policy to Direct Messages and
  Channels.

### Changed

- Added an exact dependency manifest and coordinated annotated sibling tags
  for reproducible v1.0.29 builds without date-based revision guessing.

## [1.0.28] - 2026-08-18

### Fixed

- Fixed RNode startup compatibility by treating optional EEPROM information as
  advisory instead of rejecting otherwise usable hardware, including the T114.
- Restored reliable BLE transmission after an RNode connects.
- Fixed Announce sometimes staying queued even while an external RNode was
  connected and ready to transmit.
- Fixed Linux AppImage startup crashes caused by incompatible system
  AppIndicator and GLib libraries.
- Simplified interface status messages so connection and hardware warnings are
  shown as plain yellow text instead of pill-shaped badges.

## [1.0.27] - 2026-08-17

### Changed

- Classified every Rust package as application internal and added pinned,
  CI-enforced API snapshots to protect coordinated workspace changes without
  presenting Ratspeak as a public Rust SDK.
- Preserved and now inspects every name-based Android Rust/Kotlin JNI boundary
  in minified release artifacts, restoring BLE RNode, USB permission, platform
  replay, native file save, and call/voice-message audio entry points that R8
  could rename or remove beginning with `1.0.26d`.
- Adopted upstream `opus-rs` 0.1.29 through rsLXST with heap-backed codec
  state, raised the unified first-party MSRV to Rust 1.87, retained Android
  ARMv7 voice support, and made Android i686 explicitly unsupported.
- Qualified the `1.0.27` source with one reviewed, exact component graph for
  CI and every platform release workflow: rsReticulum/rsLXMF 1.2, rsLXST 0.2,
  and lrgp 0.4.1.
- Added platform-scoped source BOM generation with both Cargo lockfile hashes,
  exact component commits, component compatibility versions, declared release
  toolchains, and runner-observed tool versions.
- Pinned the Node runtime used to qualify release source and emit BOM evidence.
- Made the Android and iOS build numbers monotonic and independent of the
  user-visible marketing version.
- Declared every first-party Ratspeak package non-publishable and recorded
  compatible versions alongside all sibling path dependencies.

[Unreleased]: https://github.com/ratspeak/Ratspeak/compare/v1.0.37...HEAD
[1.0.37]: https://github.com/ratspeak/Ratspeak/compare/v1.0.36...v1.0.37
[1.0.36]: https://github.com/ratspeak/Ratspeak/compare/v1.0.35...v1.0.36
[1.0.35]: https://github.com/ratspeak/Ratspeak/compare/v1.0.34...v1.0.35
[1.0.34]: https://github.com/ratspeak/Ratspeak/compare/v1.0.33...v1.0.34
[1.0.33]: https://github.com/ratspeak/Ratspeak/compare/v1.0.32...v1.0.33
[1.0.32]: https://github.com/ratspeak/Ratspeak/compare/v1.0.31...v1.0.32
[1.0.31]: https://github.com/ratspeak/Ratspeak/compare/v1.0.30...v1.0.31
[1.0.30]: https://github.com/ratspeak/Ratspeak/compare/v1.0.29...v1.0.30
[1.0.29]: https://github.com/ratspeak/Ratspeak/compare/v1.0.28...v1.0.29
[1.0.28]: https://github.com/ratspeak/Ratspeak/compare/v1.0.27...v1.0.28
[1.0.27]: https://github.com/ratspeak/Ratspeak/compare/v1.0.26o...v1.0.27
