## v2.0.1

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
