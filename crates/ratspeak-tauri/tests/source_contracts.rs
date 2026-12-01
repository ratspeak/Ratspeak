use std::fs;
use std::path::{Path, PathBuf};

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .expect("repo root")
        .to_path_buf()
}

fn collect_files(root: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_files(&path, out);
        } else {
            out.push(path);
        }
    }
}

fn read_source(path: impl AsRef<Path>) -> std::io::Result<String> {
    fs::read_to_string(path).map(|source| source.replace("\r\n", "\n").replace('\r', "\n"))
}

fn rust_struct_literal_blocks<'a>(source: &'a str, marker: &str) -> Vec<&'a str> {
    source
        .match_indices(marker)
        .map(|(idx, _)| {
            let tail = &source[idx..];
            let start = tail.find('{').expect("struct literal start");
            let mut depth = 0usize;
            for (offset, ch) in tail[start..].char_indices() {
                match ch {
                    '{' => depth += 1,
                    '}' => {
                        depth = depth.saturating_sub(1);
                        if depth == 0 {
                            return &tail[..start + offset + 1];
                        }
                    }
                    _ => {}
                }
            }
            panic!("unterminated struct literal for {marker}");
        })
        .collect()
}

fn rust_call_blocks<'a>(source: &'a str, call_path: &str) -> Vec<&'a str> {
    let marker = format!("{call_path}(");
    source
        .match_indices(&marker)
        .map(|(idx, _)| {
            let tail = &source[idx..];
            let start = call_path.len();
            let mut depth = 0usize;
            for (offset, ch) in tail[start..].char_indices() {
                match ch {
                    '(' => depth += 1,
                    ')' => {
                        depth = depth.saturating_sub(1);
                        if depth == 0 {
                            return &tail[..start + offset + 1];
                        }
                    }
                    _ => {}
                }
            }
            panic!("unterminated function call for {call_path}");
        })
        .collect()
}

fn rust_function_block<'a>(source: &'a str, function_name: &str) -> &'a str {
    let marker = format!("fn {function_name}(");
    let index = source
        .find(&marker)
        .unwrap_or_else(|| panic!("missing function {function_name}"));
    let tail = &source[index..];
    let start = tail.find('{').expect("function body start");
    let mut depth = 0usize;
    for (offset, ch) in tail[start..].char_indices() {
        match ch {
            '{' => depth += 1,
            '}' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    return &tail[..start + offset + 1];
                }
            }
            _ => {}
        }
    }
    panic!("unterminated function {function_name}");
}

#[test]
fn channels_keep_hubs_live_only_and_wire_bounded_local_history_across_the_product() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    let channels_js =
        read_source(root.join("dashboard/static/js/channels.js")).expect("channels js");
    let channels_css =
        read_source(root.join("dashboard/static/css/09-channels.css")).expect("channels css");
    let ui_shared =
        read_source(root.join("dashboard/static/js/ui_shared.js")).expect("shared ui js");
    let responsive_css =
        read_source(root.join("dashboard/static/css/13-responsive.css")).expect("responsive css");
    let nav_js = read_source(root.join("dashboard/static/js/nav.js")).expect("nav js");
    let android_activity = read_source(
        root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt"),
    )
    .expect("Android activity");
    let build_css = read_source(root.join("dashboard/build-css.sh")).expect("css build script");
    let runtime = read_source(root.join("crates/ratspeak-runtime/src/channels.rs"))
        .expect("channels runtime");
    let channel_hub = read_source(root.join("crates/ratspeak-runtime/src/channel_hub.rs"))
        .expect("channel hub runtime");
    let commands = read_source(root.join("crates/ratspeak-tauri/src/commands/channels.rs"))
        .expect("channels commands");
    let snapshot_order_test =
        read_source(root.join("scripts/dashboard/test_channels_snapshot_order.js"))
            .expect("channels snapshot ordering test");
    let history_test = read_source(root.join("scripts/dashboard/test_channels_history.js"))
        .expect("channels history test");
    let unread_test = read_source(root.join("scripts/dashboard/test_channels_unread.js"))
        .expect("channels unread test");
    let notification_route_test =
        read_source(root.join("scripts/dashboard/test_channels_notification_route.js"))
            .expect("channels notification route test");
    let share_test = read_source(root.join("scripts/dashboard/test_channels_share.js"))
        .expect("channels share test");
    let hub_switcher_test =
        read_source(root.join("scripts/dashboard/test_channels_hub_switcher.js"))
            .expect("channels hub switcher test");
    let hub_profile_test = read_source(root.join("scripts/dashboard/test_channels_hub_profile.js"))
        .expect("channels hub profile test");
    let tauri_events =
        read_source(root.join("dashboard/static/js/tauri_events.js")).expect("tauri event bridge");
    let tauri_lib = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri lib");
    let tauri_build = read_source(root.join("src-tauri/build.rs")).expect("tauri build script");
    let db = read_source(root.join("crates/ratspeak-db/src/db.rs")).expect("database source");

    assert!(index.contains("data-view=\"channels\""));
    assert!(index.contains("id=\"view-channels\""));
    assert!(index.contains("/static/js/channels.js"));
    assert!(index.contains("id=\"channel-message-input\""));
    assert!(!index.contains("Group conversations"));
    assert!(!index.contains("channels-sidebar-subtitle"));
    assert!(index.contains("<h2 class=\"ui-pane-title\" id=\"channels-title\">Channels</h2>"));
    assert!(index.contains("<div class=\"ch-hub\" id=\"channel-hub-strip\""));
    assert!(!index.contains("channel-hub-menu-btn"));
    assert!(!index.contains("channels-connect-btn"));
    assert!(!index.contains("channel-room-menu-btn"));
    assert!(!index.contains("channel-hub-add-btn"));
    assert!(!index.contains("channel-hub-switcher-chevron"));
    assert!(!index.contains("channel-live-beacon"));
    assert!(index.contains("id=\"channel-owned-hub\""));
    assert!(index.contains("id=\"channel-owned-hub-manage\""));
    assert!(!index.contains("channels-refresh-btn"));
    assert!(index.contains("id=\"channel-members-back\""));
    assert!(!index.contains("Messages are not saved and disappear when this session ends."));
    assert!(!index.contains("id=\"channel-session-banner\""));
    assert_eq!(
        channels_js
            .matches("A hub can read and relay channel messages")
            .count(),
        1,
        "hub-readability disclosure belongs in the one-time consent, not repeated channel chrome"
    );
    assert!(channels_js.contains("Ratspeak saves only identity-sealed ciphertext"));
    assert!(channels_js.contains("only after the hub confirms membership"));
    assert!(channels_js.contains("has_stored_join_key"));
    assert!(channels_js.contains("remember_key: !!key && rememberKey.checked"));
    assert!(channels_js.contains("keyInput.value = '';"));
    assert!(channels_js.contains("RS.listen('channels_snapshot'"));
    assert!(channels_js.contains("function _channelsSnapshotIsNewer"));
    assert!(channels_js.contains("incoming.generation > existing.generation"));
    assert!(channels_js.contains("incoming.revision > existing.revision"));
    assert!(channels_js.contains("RS.listen('announce_received'"));
    assert!(channels_js.contains("function _channelsBuildHubMark"));
    assert!(channels_js.contains("function _channelsHubDistance"));
    assert!(channels_js.contains("function channelsConnectToHub"));
    assert!(channels_js.contains("function _channelsHubSwitcherModel"));
    assert!(channels_js.contains("function _channelsHubConnectMode"));
    assert!(channels_js.contains("function channelsOpenHubMenu(trigger)"));
    assert!(!channels_js.contains("function channelsOpenHubSwitcher"));
    assert!(!channels_js.contains("action === 'hub-actions'"));
    assert!(channels_js.contains("channelsOpenHubMenu(row);"));
    assert!(
        !channels_js.contains("hubSwitcher.addEventListener('click', channelsOpenHubSwitcher)")
    );
    assert!(channels_js.contains("Only one hub can be connected at a time"));
    assert!(channels_js.contains("History stays on this device"));
    assert!(channels_js.contains("label: 'Add a hub by address\\u2026', icon: 'plus'"));
    assert!(channels_js.contains("label: 'Share this hub', icon: 'qr'"));
    assert!(channels_js.contains("label: 'Hub details', icon: 'info'"));
    assert!(channels_js.contains("var handle = RS.kit.menu(trigger, {"));
    assert!(channels_js.contains("switching: connectMode.kind === 'switch'"));
    assert!(channels_js.contains("'Could not switch channel hubs.'"));
    assert!(channels_js.contains("openedEpoch === _channelsHistoryEpoch"));
    assert!(
        channels_js.contains("openedGeneration === (Number(channelsSnapshot.generation) || 0)")
    );
    assert!(channels_js.contains("if (_channelsHubMenu) RS.kit.closeMenu();"));
    assert!(channels_js.contains("channelHubOwnDestinationHash"));
    assert!(!channels_js.contains("hub.nearby ? 'Nearby' : 'Recent'"));
    assert!(channels_js.contains("TextEncoder"));
    assert!(channels_js.contains("channel-transition-card"));
    assert!(channels_js.contains("Messages unlock when the hub confirms your membership."));
    assert!(channels_js.contains("dataset.channelAction = 'retry-room'"));
    assert!(channels_js.contains("case 'joined': return 'Live';"));
    assert!(channels_js.contains("case 'reconnecting': return 'Reconnecting';"));
    assert_eq!(channels_js.matches("return 'Live'").count(), 1);
    assert!(channels_js.contains("function _channelsIdentityTone"));
    assert!(!channels_js.contains("function _channelsInitials"));
    assert!(!channels_css.contains(".ch-hub-menu"));
    assert!(!channels_css.contains("@keyframes channelHubSignalLap"));
    assert!(channels_css.contains(".channel-hub-switch-impact"));
    assert!(!channels_css.contains(".channel-connection-trust"));
    assert!(channels_js.contains("function _channelsBuildHubNotice"));
    assert!(channels_js.contains("function _channelsBuildHubGreeting"));
    assert!(channels_js.contains("function _channelsIsRemotePresenceItem"));
    assert!(channels_js.contains("if (_channelsIsRemotePresenceItem(item)) return;"));
    assert!(channels_js.contains("function _channelsGroupConsecutiveMessages"));
    assert!(channels_js.contains("function _channelsLoadHistory"));
    assert!(channels_js.contains("RS.invoke('api_channel_history'"));
    assert!(channels_js.contains("RS.invoke('api_channel_participants'"));
    assert!(channels_js.contains("function _channelsMemberRosterModel"));
    assert!(channels_js.contains("'Here now \\u00b7 '"));
    assert!(channels_js.contains("'Seen here \\u00b7 '"));
    assert!(channels_js.contains("var CHANNEL_SEEN_WINDOW_MS = 24 * 60 * 60 * 1000;"));
    assert!(!channels_js.contains("'Offline'"));
    assert!(channels_js.contains("before: older ? entry.next_before : null"));
    assert!(channels_js.contains("function _channelsSyncHistory"));
    assert!(channels_js.contains("after: after"));
    assert!(channels_js.contains("function _channelsTimelineEntries"));
    assert!(channels_js.contains("function _channelsRememberedRoomTopic"));
    assert!(!channels_js.contains("Saved locally \\u00b7 open"));
    assert!(!channels_js.contains("\\u00b7 stored on this device"));
    assert!(channels_js.contains("_channelsListGroup(list, 'History')"));
    assert!(channels_js.contains("_channelsListNote('No currently active channels')"));
    assert!(channels_css.contains(".ch-list-note"));
    assert!(channels_js.contains("function channelsSelectHistoryRoom"));
    assert!(channels_js.contains("function channelsApplyUnread"));
    assert!(channels_js.contains("RS.invoke('api_channel_unread')"));
    assert!(channels_js.contains("RS.invoke('mark_channel_room_read'"));
    assert!(channels_js.contains("RS.invoke('set_channel_room_notification_level'"));
    assert!(channels_js.contains("function channelsPrepareVisibleRead"));
    assert!(channels_js.contains("function _channelsInsertQuote"));
    assert!(channels_js.contains("function _channelsInsertMemberMention"));
    assert!(channels_js.contains("function channelsOpenNotificationRoute"));
    assert!(channels_js.contains("api_channel_room_index"));
    assert!(channels_js.contains("latest_recorded_at_ms"));
    assert!(!channels_js.contains("Local timeline"));
    assert!(channels_js.contains("Load earlier"));
    assert!(!channels_js.contains("localStorage.setItem"));
    assert!(channels_js.contains("function _channelsAppendMemberDetail"));
    assert!(ui_shared.contains("RS.composer.applyTypingPolicy = function(input)"));
    assert!(ui_shared.contains("RS.composer.bindTypingPolicy = function(input)"));
    assert!(ui_shared.contains("event.inputType !== 'insertReplacementText'"));
    assert!(channels_js.contains("RS.composer.bindTypingPolicy(input);"));
    assert!(!channels_js.contains("function _channelsApplyComposerTypingPolicy"));
    assert!(channels_js.contains("PeersCache.enriched()"));
    assert!(channels_js.contains("services.indexOf('lxmf.delivery')"));
    assert!(channels_js.contains("disableAutoCorrect(roomInput)"));
    assert!(channels_js.contains("You\\u2019re already in "));
    assert!(channels_js.contains("result.local_command"));
    assert!(responsive_css.contains(".channels-layout.view-channel-detail"));
    assert!(responsive_css.contains("body.view-channel-detail .shell-tabbar"));
    assert!(responsive_css.contains("calc(56px + var(--sat))"));
    assert!(responsive_css.contains("body.view-channel-detail .main-content"));
    assert!(responsive_css.contains(".channels-layout.room-live.members-open"));
    assert!(responsive_css.contains(".channel-room-pane > .cmp {"));
    assert!(responsive_css.contains("calc(var(--chat-inset) + var(--sar))"));
    assert!(responsive_css.contains("calc(var(--chat-inset) + var(--sal))"));
    assert!(channels_css.contains(".channel-members-scrim"));
    assert!(channels_css.contains(".channels-layout.room-live.members-open {"));
    assert!(channels_css.contains(".channel-transition-rail"));
    assert!(channels_css.contains(".channel-hub-greeting"));
    assert!(channels_css.contains(".channel-hub-home"));
    assert!(channels_css.contains(".channel-hub-profile-capabilities"));
    assert!(!channels_css.contains(".channel-hub-greeting-delivery"));
    assert!(channels_css.contains(".ch-msg--cont"));
    assert!(!channels_css.contains(".channel-presence-event"));
    assert!(!channels_css.contains(".channel-presence-summary"));
    assert!(channels_css.contains(".channel-history-rail"));
    assert!(channels_css.contains(".ch-day"));
    assert!(channels_css.contains(".ch-new"));
    assert!(channels_css.contains(".ch-member-facts"));
    assert!(channels_css.contains(".ch-msg.is-mention"));
    assert!(channels_css.contains(".ch-msg-actions"));
    assert!(channels_js.contains("layout.classList.remove('members-open')"));
    assert!(build_css.contains("09-channels.css"));
    assert!(tauri_build.contains(r#""09-channels.css""#));

    assert!(nav_js.contains("var MOBILE_TAB_SLOTS = ['peers', 'message', 'channels', 'more'];"));
    assert!(nav_js.contains(
        "var MORE_VIEWS = ['contacts', 'identity', 'network', 'activity', 'games', 'settings'];"
    ));
    assert!(!nav_js.contains("if (viewId === 'channels') return 'message';"));
    assert!(nav_js.contains("function setMessageUnreadSource"));
    assert!(nav_js.contains("var _messageUnreadSources = { direct: 0, channels: 0 };"));
    assert!(index.contains(
        "<button type=\"button\" class=\"ui-tab\" data-view=\"channels\" aria-label=\"Channels\">"
    ));
    assert!(index.contains("id=\"bb-channels-unread\""));
    // More: you (Identity) first, then the destinations.
    assert!(index.contains("id=\"more-identity\" data-view=\"identity\""));
    let more = index
        .split("<button type=\"button\" class=\"ui-menu-item\" role=\"menuitem\" data-view=\"")
        .skip(1)
        .filter_map(|rest| rest.split('"').next())
        .collect::<Vec<_>>();
    assert_eq!(
        more,
        ["contacts", "games", "network", "activity", "settings"]
    );
    assert!(!index.contains("data-message-mode="));
    assert!(nav_js.contains("item.setAttribute('aria-current', 'page')"));
    assert!(nav_js.contains("'Channels' + (channels > 0 ? ', ' + channels + ' unread' : '')"));
    let keyboard_detection = nav_js
        .split("function initKeyboardDetection()")
        .nth(1)
        .and_then(|tail| tail.split("function initTextareaAutoGrow()").next())
        .expect("keyboard detection function");
    assert!(keyboard_detection.contains("'view-chat-detail'"));
    assert!(keyboard_detection.contains("'view-channel-detail'"));
    assert!(keyboard_detection.contains("keyboardOpen && inConversationDetail"));
    assert!(keyboard_detection.contains("'--visual-viewport-height'"));
    assert!(keyboard_detection.contains("'--visual-viewport-top'"));
    assert!(keyboard_detection.contains("'--keyboard-inset'"));
    assert!(keyboard_detection.contains("vv.pageTop"));
    assert!(keyboard_detection.contains("bodyRect.top"));
    assert!(keyboard_detection.contains("if (_isChatComposerField(el)) {"));
    assert!(nav_js.contains(
        "return !!el && (el.id === 'lxmf-input' || el.id === 'lxmf-title' || el.id === 'channel-message-input');"
    ));
    assert!(!keyboard_detection.contains("scheduleViewportSettle"));
    assert!(keyboard_detection.contains("active.closest('.bottom-sheet.open')"));
    assert!(keyboard_detection.contains("'data-keyboard-platform'"));
    assert!(!nav_js.contains("function _androidImeViewportMetrics"));
    assert!(!nav_js.contains("window.ratspeakApplyNativeImeGeometry"));
    assert!(nav_js.contains("if (isIOS()) window.addEventListener('resize', onResize)"));
    assert!(nav_js.contains("_setRootStyleProperty('--app-height', currentHeight + 'px')"));
    assert!(nav_js.contains("style.setProperty('--app-height', currentHeight + 'px')"));
    assert!(nav_js.contains("if (isIOS()) onResize();"));
    assert!(android_activity.contains("view.setPadding(bars.left, 0, bars.right, ime.bottom)"));
    assert!(!android_activity.contains("appOwnsVisibleIme"));
    assert!(!android_activity.contains("inputMethod.isActive(webView)"));
    assert!(android_activity.contains(".setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)"));
    assert!(responsive_css.contains(
        "html[data-keyboard-platform=\"ios\"].keyboard-open body.view-chat-detail .app-layout"
    ));
    assert!(responsive_css.contains(
        "html[data-keyboard-platform=\"ios\"].keyboard-open body.view-channel-detail .app-layout"
    ));
    assert!(responsive_css.contains("top: var(--visual-viewport-top, 0px);"));
    assert!(tauri_events.contains("function _decodeChannelNotificationRoute"));
    assert!(tauri_events.contains("window.channelsOpenNotificationRoute"));

    assert!(runtime.contains("Observed room membership remains session-scoped"));
    assert!(runtime.contains("bounded client-local append log"));
    assert!(runtime.contains("never routed through the"));
    assert!(runtime.contains("LXMF conversation store"));
    assert!(runtime.contains("TRANSCRIPT_LIMIT"));
    assert!(runtime.contains("pub struct ChannelsHistorySnapshot"));
    assert!(runtime.contains("HISTORY_COMMAND_BUFFER"));
    assert!(runtime.contains("ChannelHistoryCommand::Barrier"));
    assert!(runtime.contains("pub async fn flush_history"));
    assert!(runtime.contains("command_tx.try_send"));
    assert!(runtime.contains("db::append_channel_history_events"));
    assert!(runtime.contains("fn contains_exact_mention"));
    assert!(runtime.contains("fn channel_text_mentions"));
    assert!(runtime.contains("NativeNotification::channel"));
    assert!(runtime.contains("4_000_000"));
    assert!(runtime.contains("JOIN_CONFIRM_TIMEOUT"));
    assert!(runtime.contains("apply_rrcd_room_status_notice"));
    assert!(runtime.contains("parse_rrcd_room_status"));
    assert!(runtime.contains("hub-attested observation of its source"));
    assert!(runtime.contains("room.members_complete = false"));
    assert!(runtime.contains("pub struct ChannelHubGreetingSnapshot"));
    assert!(runtime.contains("pub hub_greeting: Option<ChannelHubGreetingSnapshot>"));
    assert!(runtime.contains("pub greeting: Option<ChannelHubGreetingSnapshot>"));
    assert!(runtime.contains("HUB_GREETING_RESOURCE_MAX_BYTES: usize = 16 * 1024"));
    assert!(runtime.contains("handle_hub_greeting_resource_offer"));
    assert!(runtime.contains("apply_hub_greeting_resource_completion"));
    assert!(runtime.contains("offer.total_segments() == 1"));
    assert!(runtime.contains("pub generation: u64"));
    assert!(runtime.contains("pub revision: u64"));
    assert!(runtime.contains("pub const CHANNELS_CONNECTION_BUDGET: usize = 1"));
    assert!(runtime.contains("pub service_model_version: u16"));
    assert!(runtime.contains("pub selected_hub_destination: Option<String>"));
    assert!(runtime.contains("pub struct ChannelHubDesiredSnapshot"));
    assert!(runtime.contains("pub struct ChannelHubObservedSnapshot"));
    assert!(runtime.contains("pub struct ChannelHubDurableSnapshot"));
    assert!(runtime.contains("pub struct ChannelHubRecoverySnapshot"));
    assert!(runtime.contains("RECONNECT_MAX_DELAY"));
    assert!(runtime.contains("RECONNECT_STABLE_RESET"));
    assert!(runtime.contains("prepare_auto_rejoin"));
    assert!(!runtime.contains("\"Reconnected to hub\""));
    assert!(runtime.contains("nickname_only_join"));
    assert!(channels_js.contains("function _channelsIsConnectionLifecycleItem"));
    assert!(channels_js.contains("item.text === 'Reconnected to hub'"));
    assert!(runtime.contains("ROOM_SECRET_SEAL_SCHEME"));
    assert!(runtime.contains(".encrypt(&plaintext, None)"));
    assert!(runtime.contains("complete_pending_join_secret"));
    assert!(runtime.contains("SAVED_ROOM_KEY_REJECTED"));
    assert!(runtime.contains("ROOM_KEY_REQUIRED"));
    assert!(runtime.contains("pub has_stored_join_key: bool"));
    assert!(runtime.contains("pub join_key_required: bool"));
    assert!(runtime.contains("db::set_channel_hub_desired"));
    assert!(runtime.contains("db::set_channel_room_desired"));
    assert!(runtime.contains("snapshot.revision = revision.saturating_add(1)"));
    assert!(runtime.contains("WELCOME source does not match the authenticated hub"));
    assert!(commands.contains("fn parse_local_composer_command"));
    assert!(runtime.contains("pub async fn connect_known"));
    assert!(runtime.contains("channel hub identity does not match its destination"));
    assert!(channel_hub.contains("public identity data and is never serialized"));
    assert!(channel_hub.contains("pub fn public_key(&self) -> [u8; 64]"));
    assert!(commands.contains("Identity::from_file(&identity_path)"));
    assert!(commands.contains(".connect_known("));
    assert!(commands.contains("LocalComposerCommand::Join"));
    assert!(commands.contains("LocalComposerCommand::Part"));
    assert!(commands.contains("pub remember_key: bool"));
    assert!(commands.contains(".join_with_key_policy("));
    assert!(commands.contains("\"/list\""));
    assert!(
        commands
            .matches("\"snapshot\": channels.snapshot()")
            .count()
            >= 4
    );
    assert!(commands.matches("\"snapshot\": snapshot").count() >= 2);
    assert!(
        snapshot_order_test.contains("a delayed API batch must not overwrite a newer live event")
    );
    assert!(snapshot_order_test.contains("an older manager generation can never supersede"));
    assert!(
        snapshot_order_test.contains("direct joins must not start the stale multi-query reload")
    );
    assert!(history_test.contains("the opaque 64-bit cursor must remain a string"));
    assert!(history_test.contains("receive sequence, not peer timestamps"));
    assert!(history_test.contains("forward catch-up closes the gap"));
    assert!(history_test.contains("previous identity epoch must be discarded"));
    assert!(unread_test.contains("background rooms must never be marked read"));
    assert!(unread_test.contains("dedicated mobile Channels badge"));
    assert!(notification_route_test.contains("invalid UTF-8 must never reach navigation"));
    assert!(notification_route_test.contains("must never reconnect or carry a room key"));
    for command in [
        "api_channels",
        "api_channel_history",
        "api_channel_participants",
        "api_channel_unread",
        "mark_channel_room_read",
        "set_channel_room_notification_level",
        "discover_channel_hubs",
        "refresh_channel_directory",
        "api_channel_share",
        "api_preview_channel_share",
        "connect_channel_hub",
        "disconnect_channel_hub",
        "join_channel",
        "part_channel",
        "send_channel_message",
        "api_saved_channel_hubs",
        "api_saved_channel_rooms",
        "api_channel_room_index",
    ] {
        assert!(commands.contains(&format!("fn {command}")));
        assert!(tauri_lib.contains(command));
    }

    let channel_schema = db
        .split("CREATE TABLE IF NOT EXISTS channel_hubs")
        .nth(1)
        .and_then(|tail| {
            tail.split("CREATE INDEX IF NOT EXISTS idx_channel_rooms")
                .next()
        })
        .expect("channel bookmark schema");
    assert!(!channel_schema.contains("message_body"));
    assert!(!channel_schema.contains("transcript"));
    assert!(!channel_schema.contains("member_hash"));
    assert!(channel_schema.contains("desired_connected"));
    assert!(channel_schema.contains("desired_joined"));
    assert!(channel_schema.contains("join_key_required"));
    assert!(channel_schema.contains("CREATE TABLE IF NOT EXISTS channel_room_secrets"));
    assert!(channel_schema.contains("ciphertext           BLOB NOT NULL"));
    assert!(channel_schema.contains("idx_channel_hubs_identity_desired"));
    assert!(db.contains("CREATE TABLE IF NOT EXISTS channel_history"));
    assert!(db.contains("recorded_at_ms"));
    assert!(db.contains("idx_channel_history_room_sequence"));
    assert!(db.contains("idx_channel_history_identity_sequence"));
    assert!(db.contains("CHANNEL_HISTORY_MAX_EVENTS_PER_ROOM"));
    assert!(db.contains("CHANNEL_HISTORY_MAX_EVENTS_PER_IDENTITY"));
    assert!(db.contains("CHANNEL_HISTORY_MAX_EVENTS_GLOBAL"));
    assert!(db.contains("CHANNEL_HISTORY_MAX_PAYLOAD_BYTES_PER_ROOM"));
    assert!(db.contains("CHANNEL_HISTORY_MAX_PAYLOAD_BYTES_PER_IDENTITY"));
    assert!(db.contains("CHANNEL_HISTORY_MAX_PAYLOAD_BYTES_GLOBAL"));
    assert!(db.contains("CREATE TABLE IF NOT EXISTS channel_history_room_usage"));
    assert!(db.contains("channel_history_usage_after_insert"));
    assert!(db.contains("channel_history_usage_after_delete"));
    assert!(db.contains("pub struct ChannelHistoryPage"));
    assert!(db.contains("pub fn list_channel_history_after"));
    assert!(db.contains("pub next_after: Option<String>"));
    assert!(db.contains("pub struct ChannelRoomIndexEntry"));
    assert!(db.contains("pub fn list_channel_room_index"));
    assert!(db.contains("pub topic: Option<String>"));
    assert!(db.contains("mentioned             INTEGER NOT NULL DEFAULT 0"));
    assert!(db.contains("CREATE TABLE IF NOT EXISTS channel_room_state"));
    assert!(db.contains("pub struct ChannelUnreadSummary"));
    assert!(db.contains("pub fn mark_channel_room_read"));
    assert!(db.contains("pub fn set_channel_room_notification_level"));
    assert!(db.contains("pub fn get_channel_unread_summary"));
    assert!(channels_js.contains("service_model_version: 3"));
    assert!(channels_js.contains("connection_budget: 1"));
    assert!(channels_js.contains("selected_hub_destination: null"));
    assert!(channels_js.contains("durability: {"));
    assert!(channels_js.contains("directory: {"));
    assert!(channels_js.contains("RS.invoke('refresh_channel_directory')"));
    assert!(commands.contains(r#"CHANNEL_SHARE_SCHEME: &str = "ratspeak""#));
    assert!(commands.contains(r#"CHANNEL_SHARE_HOST: &str = "channel""#));
    assert!(commands.contains("CHANNEL_SHARE_MAX_BYTES: usize = 230"));
    assert!(commands.contains("Channel share contains an unsupported field"));
    assert!(commands.contains("target.payload != payload"));
    assert!(channels_js.contains("RS.invoke('api_channel_share'"));
    assert!(channels_js.contains("RS.invoke('api_preview_channel_share'"));
    assert!(channels_js.contains("previewCommand: 'api_preview_channel_share'"));
    assert!(channels_js.contains("preserve_pending_share: true"));
    assert!(channels_css.contains(".ch-qr"));
    assert!(channels_js.contains("noun: 'Hub address'"));
    assert!(!channels_js.contains("The link contains no channel key"));
    assert!(channels_css.contains(".channel-share-input"));
    assert!(share_test.contains("channel share tests passed"));
    assert!(hub_switcher_test.contains("channel hub switcher tests passed"));
    assert!(hub_profile_test.contains("channel hub profile tests passed"));
}

#[test]
fn channels_first_view_follows_the_network_and_names_each_step() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    let channels_js =
        read_source(root.join("dashboard/static/js/channels.js")).expect("channels js");
    let channel_hub_js =
        read_source(root.join("dashboard/static/js/channel_hub.js")).expect("channel hub js");
    let channels_css =
        read_source(root.join("dashboard/static/css/09-channels.css")).expect("channels css");
    let tauri_events =
        read_source(root.join("dashboard/static/js/tauri_events.js")).expect("tauri event bridge");
    let first_view_test = read_source(root.join("scripts/dashboard/test_channels_first_view.js"))
        .expect("channels first view test");

    // The hub strip and the first screen say what is true for the network and hub state.
    for copy in [
        "'Not connected'",
        "'No network'",
        "'No hub yet'",
        "'Network connected'",
        "'Connected as '",
        "'Reconnecting\\u2026'",
        "'Connecting\\u2026'",
        "'Session ended'",
        "'Channels need a network'",
        "'Channels are group chats hosted on hubs. Connect to a network to find hubs nearby and on the internet.'",
        "'Connect to a network'",
        "'Open Network'",
        "'Listening for hubs'",
        "'Hubs show up as they announce. Most announce every 15 minutes, so this can take a little while.'",
        "'No hubs heard yet.'",
        "'Add a hub by address'",
        "'From its link, QR code, or address'",
        "'Hubs nearby'",
        "'Saved'",
        "'Hubs you can join show here once you\\u2019re online.'",
        "'Choose a hub'",
        "'A hub hosts channels. Pick one from the list, or add one by its address.'",
        "'Securing the link. Your channels rejoin on their own once the hub answers.'",
        "'Rejoins when the hub answers'",
        "'Your hub is running'",
        "'Other hubs need a network connection.'",
    ] {
        assert!(channels_js.contains(copy), "missing first-view copy {copy}");
    }

    // One sheet takes a link, a QR code, or the 32 characters.
    for copy in [
        "'Ask the hub\\u2019s host for its link, QR code, or address.'",
        "'ratspeak:// link or 32 characters'",
        "'Scan QR code'",
        "'Paste'",
        "'Enter a ratspeak:// link or a 32-character hub address.'",
        "'Could not read the clipboard. Type or paste into the field.'",
    ] {
        assert!(channels_js.contains(copy), "missing address copy {copy}");
    }
    assert!(channels_js.contains("function channelsOpenAddressSheet"));
    assert!(channels_js.contains("setTimeout(channelsScanSharedChannel, 220)"));

    // No control promises a hub before there is one to connect to.
    for removed in [
        "Connect to a hub",
        "Choose a hub to begin",
        "No channel hubs yet",
        "No other hubs heard recently",
        "Saved hubs remain available below",
        "Enter a trusted hub address to begin",
        "Connect to a trusted hub, then choose a channel.",
        "list themselves",
        "Allow up to 15 minutes",
        "No hub has announced",
        "One hub can be live",
        "Unless marked official",
    ] {
        assert!(
            !channels_js.contains(removed),
            "{removed} must stay removed"
        );
        assert!(!index.contains(removed), "{removed} must stay removed");
    }
    assert_eq!(
        channels_js
            .matches("Only one hub can be connected at a time.")
            .count(),
        1,
        "the one-hub sentence belongs to the switch confirmation alone"
    );
    assert!(channels_js.contains("'. History stays on this device.'"));
    assert!(!channel_hub_js.contains("function channelsOpenAddSheet"));

    // Reconnect reconnects, and no tap opens a review that cannot succeed.
    assert!(channels_js.contains("function channelsReconnect"));
    assert!(channels_js.contains("{ text: 'Reconnect', action: 'reconnect', kind: 'primary' }"));
    assert!(channels_js.contains("action === 'reconnect') channelsReconnect(actionEl);"));
    assert!(!channels_js.contains("action === 'connect')"));
    assert!(channels_js.contains("function _channelsHubNeedsNetwork"));
    assert!(channels_js.contains("'Connect to a network first.'"));
    assert!(channels_js.contains("disabled: !current && (offline || blocked)"));

    // The view re-renders from the existing stats and interface events; nothing polls.
    assert!(channels_js.contains("function channelsNetworkChanged"));
    assert!(channels_js.contains("function _channelsFirstViewState"));
    assert_eq!(
        tauri_events
            .matches("if (typeof channelsNetworkChanged === 'function') channelsNetworkChanged();")
            .count(),
        2
    );
    // Connect to a network leads to Network, as in Peers; Channels opens no connect sheet.
    assert!(channels_js.contains("action === 'open-network'"));
    assert!(!channels_js.contains("openConnectModal"));
    // Desktop explains in the room pane and keeps the list a list; a phone explains in the list.
    assert!(
        channels_js.contains("_channelsOnly('phone', _channelsEmptyState(_channelsFirstView()))")
    );
    assert!(channels_css.contains(".channels-list > .ui-phone-only"));
    assert!(!channels_js.contains("pane-offers-list-action"));
    assert!(channels_css.contains(".channel-sheet-field-label-row"));
    assert!(!channels_css.contains(".channel-hub-switcher-note"));
    assert!(first_view_test.contains("channels first view tests passed"));
}

#[test]
fn native_channel_share_lifecycle_uses_rust_inbox_and_requires_preview() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    let channels =
        read_source(root.join("dashboard/static/js/channels.js")).expect("channels frontend");
    let bridge = read_source(root.join("dashboard/static/js/native_channel_share.js"))
        .expect("native channel-share bridge");
    let bridge_test = read_source(root.join("scripts/dashboard/test_channels_native_link.js"))
        .expect("native channel-share test");
    let native =
        read_source(root.join("src-tauri/src/channel_deep_link.rs")).expect("native Rust bridge");
    let lib = read_source(root.join("src-tauri/src/lib.rs")).expect("Tauri entry point");
    let cargo = read_source(root.join("src-tauri/Cargo.toml")).expect("Tauri manifest");
    let base_config: serde_json::Value = serde_json::from_str(
        &read_source(root.join("src-tauri/tauri.conf.json")).expect("base Tauri config"),
    )
    .expect("valid base Tauri config");
    let android_config: serde_json::Value = serde_json::from_str(
        &read_source(root.join("src-tauri/tauri.android.conf.json")).expect("Android Tauri config"),
    )
    .expect("valid Android Tauri config");
    let ios_config: serde_json::Value = serde_json::from_str(
        &read_source(root.join("src-tauri/tauri.ios.conf.json")).expect("iOS Tauri config"),
    )
    .expect("valid iOS Tauri config");
    assert_eq!(ios_config["bundle"]["iOS"]["developmentTeam"], "X92A7KF9SP");
    assert!(base_config["plugins"]["deep-link"].is_null());
    assert!(android_config["plugins"]["deep-link"].is_null());
    assert!(ios_config["plugins"]["deep-link"].is_null());
    for platform in ["linux", "macos", "windows"] {
        let config: serde_json::Value = serde_json::from_str(
            &read_source(
                root.join("src-tauri")
                    .join(format!("tauri.{platform}.conf.json")),
            )
            .expect("desktop Tauri config"),
        )
        .expect("valid desktop Tauri config");
        assert_eq!(
            config["plugins"]["deep-link"]["desktop"]["schemes"],
            serde_json::json!(["ratspeak", "lxm"])
        );
        assert!(config["plugins"]["deep-link"]["mobile"].is_null());
    }

    let android_manifest =
        read_source(root.join("src-tauri/gen/android/app/src/main/AndroidManifest.xml"))
            .expect("Android manifest");
    let ios_info = read_source(root.join("src-tauri/gen/apple/ratspeak_iOS/Info.plist"))
        .expect("iOS Info.plist");
    let ios_entitlements =
        read_source(root.join("src-tauri/gen/apple/ratspeak_iOS/ratspeak_iOS.entitlements"))
            .expect("iOS entitlements");
    assert!(android_manifest.contains(r#"android:scheme="ratspeak""#));
    assert!(android_manifest.contains(r#"android:host="channel""#));
    assert!(android_manifest.contains("android.intent.category.BROWSABLE"));
    assert!(ios_info.contains("<key>CFBundleURLTypes</key>"));
    assert!(ios_info.contains("<string>ratspeak</string>"));
    // Single-scene lifecycle (required by the iOS 27 SDK). A cold launch then
    // delivers its link only in the scene connection options, which Tao reports.
    assert!(ios_info.contains(
        "<key>UIApplicationSceneManifest</key>\n\t<dict>\n\t\t<key>UIApplicationSupportsMultipleScenes</key>\n\t\t<false/>"
    ));
    let tao_scene = read_source(root.join("vendor/tao-0.37.2/src/platform_impl/ios/app_state.rs"))
        .expect("Tao iOS app state");
    assert!(tao_scene.contains("msg_send![options, URLContexts]"));
    assert!(tao_scene.contains("msg_send![options, userActivities]"));
    assert!(ios_entitlements.contains("com.apple.developer.networking.multicast"));
    assert!(ios_entitlements.contains("<true/>"));
    assert!(!ios_entitlements.contains("com.apple.developer.associated-domains"));
    assert!(cargo.contains(r#"tauri-plugin-deep-link = "2.4.9""#));
    assert!(
        cargo.contains(
            r#"tauri-plugin-single-instance = { version = "2", features = ["deep-link"] }"#
        )
    );

    let single_instance = lib
        .find(".plugin(tauri_plugin_single_instance::init")
        .expect("single-instance plugin");
    let deep_link = lib
        .find(".plugin(tauri_plugin_deep_link::init())")
        .expect("deep-link plugin");
    let notification = lib
        .find(".plugin(tauri_plugin_notification::init())")
        .expect("notification plugin");
    assert!(
        single_instance < deep_link && single_instance < notification,
        "single-instance must be the first plugin for secondary-process URLs"
    );
    assert!(lib.contains("channel_deep_link::NativeChannelShareInbox::default()"));
    assert!(lib.contains("channel_deep_link::peek_native_channel_share"));
    assert!(lib.contains("channel_deep_link::ack_native_channel_share"));
    assert!(!lib.contains("channel_deep_link::take_native_channel_share"));
    assert!(lib.contains("channel_deep_link::install(app)"));
    let runtime_configuration = lib
        .find("channel_deep_link::configure_android_runtime(context.config_mut())")
        .expect("Android runtime-only plugin filter");
    assert!(runtime_configuration < lib.find(".build(context)").unwrap());
    assert!(native.contains(
        r#""mobile": [{ "scheme": ["ratspeak"], "host": "channel" }, { "scheme": ["lxm"] }]"#
    ));

    assert!(native.contains("state: Mutex<InboxState>"));
    assert!(native.contains("pending: Option<PendingShare>"));
    assert!(native.contains("state.last_revision.checked_add(1)"));
    assert!(native.contains("revision: pending.revision.to_string()"));
    assert!(native.contains("activity_generation: Option<String>"));
    assert!(native.contains("with_presentation_owner(Some(generation)"));
    assert!(native.contains("activity_generation.as_deref().is_some_and"));
    assert!(native.contains("parse_channel_share_target(payload)"));
    assert!(native.contains("app.emit(NATIVE_CHANNEL_SHARE_AVAILABLE, ())"));
    assert!(native.contains("app.deep_link().on_open_url"));
    assert!(native.contains("app.deep_link().get_current()"));
    assert!(!native.contains("std::fs"));
    assert!(!native.contains("localStorage"));

    let mut capability_files = Vec::new();
    collect_files(&root.join("src-tauri/capabilities"), &mut capability_files);
    let capabilities = capability_files
        .iter()
        .map(|path| read_source(path).expect("capability source"))
        .collect::<Vec<_>>()
        .join("\n");
    assert!(
        !capabilities.contains("deep-link:"),
        "the deep-link plugin command API must not be callable from JavaScript"
    );

    let channels_pos = index
        .find("/static/js/channels.js")
        .expect("channels script");
    let bridge_pos = index
        .find("/static/js/native_channel_share.js")
        .expect("native channel-share bridge");
    let events_pos = index
        .find("/static/js/tauri_events.js")
        .expect("general Tauri event bridge");
    assert!(channels_pos < bridge_pos && bridge_pos < events_pos);
    assert!(channels.contains("function channelsOpenNativeSharedChannel(target)"));
    assert!(channels.contains("_channelsPresentSharedTarget(target);"));
    assert!(channels.contains("hasOwnProperty.call(target, 'key')"));
    assert!(channels.contains("hasOwnProperty.call(target, 'join_key')"));

    assert!(bridge.contains("RS.invoke('peek_native_channel_share')"));
    assert!(bridge.contains("RS.invoke('ack_native_channel_share',"));
    assert!(!bridge.contains("take_native_channel_share"));
    assert!(bridge.contains("'native_channel_share_available'"));
    assert!(bridge.contains("_isSetupActive()"));
    assert!(bridge.contains(".bottom-sheet.open"));
    assert!(bridge.contains(".modal-overlay.active"));
    assert!(bridge.contains(".game-modal-overlay"));
    assert!(bridge.contains(".block-list-overlay"));
    assert!(bridge.contains("#rs-image-viewer.open"));
    assert!(bridge.contains(".action-popover.open"));
    assert!(bridge.contains("MutationObserver"));
    assert!(!bridge.contains("deep-link://new-url"));
    assert!(!bridge.contains("localStorage"));
    assert!(!bridge.contains("connect_channel_hub"));
    assert!(!bridge.contains("join_channel"));
    assert!(bridge_test.contains("native channel link tests passed"));
}

/// The hub persists operator policy and nothing else, creates rooms only for
/// the operator, and never stores a join key. Each assertion below stands for
/// a deliberate divergence from rrcd recorded in the fix registry; losing one
/// silently would be a privacy or availability regression, not a style change.
#[test]
fn channel_hub_persists_policy_only_and_gates_room_creation() {
    let root = repo_root();
    let hub = read_source(root.join("crates/ratspeak-runtime/src/channel_hub.rs"))
        .expect("channel hub runtime");
    let runtime =
        read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime lifecycle");
    let state =
        read_source(root.join("crates/ratspeak-runtime/src/state.rs")).expect("runtime state");
    let commands = read_source(root.join("crates/ratspeak-tauri/src/commands/channel_hub.rs"))
        .expect("channel hub commands");
    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    let hub_ui =
        read_source(root.join("dashboard/static/js/channel_hub.js")).expect("channel hub frontend");
    let channels_css =
        read_source(root.join("dashboard/static/css/09-channels.css")).expect("channels css");
    let responsive_css =
        read_source(root.join("dashboard/static/css/13-responsive.css")).expect("responsive css");
    let admin_ui_test = read_source(root.join("scripts/dashboard/test_channel_hub_admin.js"))
        .expect("channel hub admin UI tests");
    let db = read_source(root.join("crates/ratspeak-db/src/db.rs")).expect("database source");
    let tauri_lib = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri lib");

    // The module doc is the human-readable half of the same contract.
    assert!(hub.contains("Relay traffic is live-only"));
    assert!(hub.contains("never reach the Ratspeak database"));

    // Durable hub state is policy. No traffic, no rosters, no nicknames.
    let hub_schema = db
        .split("CREATE TABLE IF NOT EXISTS channel_hub_rooms")
        .nth(1)
        .and_then(|tail| {
            tail.split("CREATE INDEX IF NOT EXISTS idx_contacts_identity")
                .next()
        })
        .expect("hub registry schema");
    for forbidden in [
        "message_body",
        "transcript",
        "member_hash",
        "nickname",
        "members",
        "body",
    ] {
        assert!(
            !hub_schema.contains(forbidden),
            "hub registry must not store `{forbidden}`"
        );
    }
    // The join key is only ever a verifiable digest.
    assert!(hub_schema.contains("key_mac"));
    assert!(!hub_schema.contains("key_plain"));
    assert!(hub.contains("fn room_key_matches"));
    assert!(hub.contains("hmac_verify"), "key checks stay constant time");
    assert!(
        !hub.contains("room.key = Some(key)"),
        "a plaintext join key must never be stored"
    );

    // Room creation is operator-only; commands look rooms up, never create.
    assert!(hub.contains("if !self.server_ops.contains(&identity) {"));
    assert!(
        hub.matches("entry(room_name.clone()).or_default()").count() == 1,
        "only the operator-gated JOIN path may create a room"
    );
    assert!(
        !hub.contains("room.founder"),
        "founder authority is not durable"
    );

    // Registry tables are wiped with the identity that owns them.
    for table in [
        "channel_hub_rooms",
        "channel_hub_grants",
        "channel_hub_klines",
    ] {
        assert!(
            db.contains(&format!("DELETE FROM {table} WHERE identity_id = ?1")),
            "{table} must cascade with its identity"
        );
        assert!(db.contains(&format!("\"{table}\",")), "{table} must reset");
    }

    // Every reply is measured against the packet budget rather than guessed.
    assert!(hub.contains("fn text_body_budget"));
    assert!(hub.contains("fn roster_chunk_len"));
    assert!(hub.contains("fn push_notice_entries"));
    assert!(
        hub.contains("NoticeHeader::Every(&format!(\"members in {room_name}: \"))"),
        "/who repeats its prefix; NomadNet parses each packet independently"
    );

    // Activity carries hub policy, never hub content. Asserted on the event
    // declaration itself: the mapping function only ever sees minted values.
    let hub_events = hub
        .split("pub(crate) enum HubEvent {")
        .nth(1)
        .and_then(|tail| tail.split("\n}\n").next())
        .expect("hub activity event enum");
    for forbidden in ["String", "room_name", "topic", "nickname", "body", "text"] {
        assert!(
            !hub_events.contains(forbidden),
            "hub Activity events must not be able to carry `{forbidden}`"
        );
    }
    assert!(
        hub.contains("ChannelRoomToken::random()"),
        "room tokens are random, never derived from the room label"
    );

    // The IPC surface stays registered unconditionally.
    for command in [
        "channel_hub::api_channel_hub",
        "channel_hub::api_channel_hub_admin",
        "channel_hub::channel_hub_admin_mutate",
        "channel_hub::channel_hub_start",
        "channel_hub::channel_hub_stop",
        "channel_hub::set_channel_hosting_enabled",
        "channel_hub::channel_hub_set_config",
    ] {
        assert!(
            tauri_lib.contains(command),
            "{command} must stay registered"
        );
    }

    // Hosting is a desktop capability even though status IPC remains
    // available everywhere for one stable frontend contract.
    assert!(hub.contains("pub const fn channel_hub_hosting_supported()"));
    assert!(hub.contains("target_os = \"android\", target_os = \"ios\""));
    assert_eq!(
        commands.matches("ensure_supported()?;").count(),
        6,
        "every hosting-specific hub command must reject mobile hosting"
    );
    assert!(runtime.contains("channel_hub_hosting_supported()"));

    // Desktop hosting becomes discoverable as the Your hub row after explicit
    // Settings opt-in, stays separate from client session state, and obeys
    // backend support.
    assert!(index.contains("/static/js/channel_hub.js"));
    assert!(hub_ui.contains("RS.invoke('api_channel_hub')"));
    assert!(hub_ui.contains("RS.invoke('api_channel_hub_admin')"));
    assert!(hub_ui.contains("RS.invoke('channel_hub_start')"));
    assert!(hub_ui.contains("RS.invoke('channel_hub_stop')"));
    assert!(hub_ui.contains("RS.invoke('channel_hub_set_config'"));
    assert!(hub_ui.contains("RS.listen('channel_hub_snapshot'"));
    assert!(hub_ui.contains("function channelHubRenderHome"));
    assert!(hub_ui.contains("overview.supported && _channelHubHostingEnabled(overview)"));
    assert!(hub_ui.contains(
        "return !!(overview && overview.supported && _channelHubHostingEnabled(overview));"
    ));
    assert!(hub_ui.contains("function channelHubOpenOwnHub"));
    assert!(hub_ui.contains("channelHubOverview.created = true;"));
    assert!(hub_ui.contains("Some channel changes are still waiting to be saved."));
    assert!(hub_ui.contains("copyAddress.hidden = !destination"));
    assert!(channels_css.contains(".channel-host-admin-sheet"));
    assert!(channels_css.contains(".channel-host-admin-tabs"));
    assert!(channels_css.contains(".channel-host-admin-timeline"));
    assert!(channels_css.contains(".channel-host-admin-edit-sheet"));
    assert!(channels_css.contains(".channel-host-admin-editor-section"));
    assert!(channels_css.contains("unicode-bidi: plaintext"));
    assert!(responsive_css.contains(".channel-host-admin-metrics"));
    assert!(hub_ui.contains("{ title: 'Change access', size: 'md' }"));
    assert!(channels_css.contains(".channel-host-registry-warning"));
    assert!(channels_css.contains(".channel-host-copy-btn[hidden]"));
    assert!(channels_css.contains(".ch-owned"));

    // Owner projections are pull-only, identity-fenced, and rendered as text.
    // No hub-provided nickname, topic, or excerpt may become HTML or browser
    // persistence, and evidence does not poll in the background.
    let admin_renderers = hub_ui
        .split("function _channelHubAdminNode")
        .nth(1)
        .and_then(|tail| tail.split("\nfunction channelHubOpenManager").next())
        .expect("Admin Center renderers");
    for forbidden in ["innerHTML", "localStorage", "sessionStorage", "setInterval"] {
        assert!(
            !admin_renderers.contains(forbidden),
            "Admin Center renderers must not contain `{forbidden}`"
        );
    }
    let admin_manager = hub_ui
        .split("function channelHubOpenManager")
        .nth(1)
        .and_then(|tail| tail.split("\nfunction channelHubOpenOwnHub").next())
        .expect("Admin Center manager");
    assert!(admin_manager.contains("Number(nextAdmin.model_version) !== 1"));
    assert!(admin_manager.contains("nextAdmin.evidence_policy.persistent !== false"));
    assert!(admin_manager.contains("request !== adminRequest"));
    assert!(admin_manager.contains("_channelHubManagerSequence !== sequence"));
    assert!(admin_manager.contains("_channelHubIdentityGeneration === identityGeneration"));
    assert!(admin_manager.contains("RS.invoke('channel_hub_admin_mutate', { args: args })"));
    assert!(admin_manager.contains("mutationError.code === 'registry_unavailable'"));
    assert!(admin_manager.contains("adminMutationBusy"));
    assert!(!admin_manager.contains("setInterval"));
    assert!(!admin_manager.contains("localStorage"));
    for action in [
        "create_channel",
        "update_channel",
        "unregister_channel",
        "set_room_role",
        "set_room_ban",
        "set_invitation",
        "kick",
        "set_hub_ban",
    ] {
        assert!(
            admin_renderers.contains(&format!("'{action}'")),
            "Admin Center must project typed `{action}` intents"
        );
    }
    assert!(admin_renderers.contains("secretMutation.join_key = '';"));
    assert!(admin_renderers.contains("mutation.join_key = '';"));
    assert!(admin_renderers.contains("autocomplete = 'new-password'"));
    assert!(admin_renderers.contains("fixedLiveName && keyConfigured"));
    assert!(admin_renderers.contains("!!modes.join_key_configured"));
    assert!(admin_renderers.contains("roomInput.value.trim().toLowerCase();"));
    assert!(admin_renderers.contains("cancel.textContent = 'Close and review'"));
    assert!(!admin_renderers.contains("action: '/"));
    assert!(!hub_ui.contains("Recent context, not a transcript"));
    assert!(!hub_ui.contains("Memory-only and incomplete"));
    assert!(!hub_ui.contains("Policy is durable. Conversation traffic is not."));
    assert!(hub_ui.contains("Recent activity is off"));
    assert!(hub_ui.contains("recent_activity_retention_secs"));
    assert!(hub_ui.contains("[86400, '24 hours']"));
    assert!(hub_ui.contains("At startup and on this schedule, so people can find it"));
    for interval in [
        "[900, 'Every 15 minutes']",
        "[1800, 'Every 30 minutes']",
        "[3600, 'Every hour']",
        "[43200, 'Every 12 hours']",
        "[86400, 'Every 24 hours']",
    ] {
        assert!(hub_ui.contains(interval));
    }
    for removed in [
        "Operating limits",
        "Large welcome messages",
        "Large room notices",
        "[0, 'When started']",
        "[300, 'Every 5 min']",
        "[21600, 'Every 6 hours']",
    ] {
        assert!(!hub_ui.contains(removed));
    }
    assert!(hub_ui.contains("var _channelHubIdentityGeneration = 0;"));
    assert!(hub_ui.contains("identityGeneration !== _channelHubIdentityGeneration"));
    assert!(hub_ui.contains("_channelHubIdentityGeneration += 1;"));
    assert!(hub_ui.contains("dismissManager();"));
    assert!(hub_ui.contains("_channelHubAdminDismissChildren();"));
    assert!(admin_ui_test.contains("channel hub Admin Center tests passed"));

    // Configuration reads independently of live state, writes as one SQLite
    // transaction, and serializes every lifecycle mutation.
    assert!(commands.contains("pub struct ChannelHubOverview"));
    assert!(commands.contains("pub created: bool"));
    assert!(commands.contains("pub destination_hash: Option<String>"));
    assert!(runtime.contains("channel_hub::hub_identity_path"));
    assert!(commands.contains("ChannelHubSettings::load"));
    assert!(commands.contains("valid_channel_hub_announce_interval_secs"));
    assert!(commands.contains("try_set_settings"));
    assert!(commands.contains("hub.status()"));
    assert!(commands.contains("hub.admin_snapshot()"));
    assert!(commands.contains("HubStore::new"));
    assert!(commands.contains("let status = current_snapshot(state).await"));
    assert!(commands.contains("existing_hub_destination_hash(&identity_path)"));
    assert!(db.contains("pub fn try_set_settings"));
    assert!(db.contains("let transaction = conn.transaction()"));
    assert!(state.contains("pub channel_hub_control_lock: tokio::sync::Mutex<()>"));
    for command in [
        "pub async fn api_channel_hub_admin",
        "pub async fn channel_hub_admin_mutate",
        "pub async fn channel_hub_start",
        "pub async fn channel_hub_stop",
        "pub async fn set_channel_hosting_enabled",
        "pub async fn channel_hub_set_config",
    ] {
        let body = commands
            .split(command)
            .nth(1)
            .expect("hub lifecycle command");
        assert!(body.contains("channel_hub_control_lock.lock().await"));
    }

    // Owner evidence is an explicit pull through the actor, bounded in live
    // memory, and kept off the content-free Activity/event path.
    assert!(hub.contains("HubCommand::AdminSnapshot"));
    assert!(hub.contains("result_tx.send(core.admin_snapshot())"));
    assert!(hub.contains("CHANNEL_HUB_EVIDENCE_RETENTION_DEFAULT_SECS: u64 = 0"));
    assert!(hub.contains("valid_evidence_retention_secs"));
    assert!(hub.contains("CHANNEL_HUB_EVIDENCE_MAX_EVENTS"));
    assert!(hub.contains("CHANNEL_HUB_EVIDENCE_MAX_BYTES"));
    assert!(hub.contains("persistent: false"));
    assert!(hub.contains("struct HubEvidenceRecord"));
    assert!(hub.contains("Do not derive"));
}

#[test]
fn channel_hub_admin_mutations_are_actor_owned_and_durable_before_ack() {
    let root = repo_root();
    let hub = read_source(root.join("crates/ratspeak-runtime/src/channel_hub.rs"))
        .expect("channel hub runtime");
    let commands = read_source(root.join("crates/ratspeak-tauri/src/commands/channel_hub.rs"))
        .expect("channel hub commands");

    // Plaintext join-key input has no formatting or serialization surface and
    // becomes a zeroizing runtime value immediately at the IPC boundary.
    for declaration in [
        "pub struct ChannelHubAdminSecret",
        "pub enum ChannelHubAdminMutation",
    ] {
        let prefix = hub
            .split(declaration)
            .next()
            .expect("sensitive runtime declaration");
        let declaration_attributes = prefix.rsplit("\n\n").next().unwrap_or_default();
        assert!(
            !declaration_attributes.contains("derive("),
            "{declaration} must not derive formatting or serialization"
        );
    }
    let args_prefix = commands
        .split("pub enum ChannelHubAdminMutationArgs")
        .next()
        .expect("sensitive IPC declaration");
    let args_attributes = args_prefix.rsplit("\n\n").next().unwrap_or_default();
    assert!(!args_attributes.lines().any(|line| {
        let line = line.trim_start();
        line.starts_with("#[derive") && line.contains("Debug")
    }));
    assert!(hub.contains("pub struct ChannelHubAdminSecret(Zeroizing<String>);"));
    assert!(commands.contains("join_key.map(ChannelHubAdminSecret::new)"));
    assert!(commands.contains("let join_key = join_key.map(ChannelHubAdminSecret::new);"));

    // The Tauri command serializes with lifecycle changes, rejects stopped
    // mutation, requires a full identity hash, and never writes HubStore.
    let mutation_command = commands
        .split("pub async fn channel_hub_admin_mutate")
        .nth(1)
        .and_then(|tail| tail.split("\n#[tauri::command]").next())
        .expect("admin mutation command");
    assert!(mutation_command.contains("channel_hub_control_lock.lock().await"));
    assert!(mutation_command.contains("active_operator_identity(&state)"));
    assert!(mutation_command.contains("state.channel_hub_handle().ok_or_else"));
    assert!(mutation_command.contains("hub.admin_mutate(actor_identity, mutation)"));
    assert!(!mutation_command.contains("HubStore"));
    assert!(commands.contains("validate_hex(value, 32, 32)"));

    // Authorization and every state transition happen in HubCore. Durable
    // access state requires a registered room; live kick remains live-only;
    // server operators cannot be deopped, kicked, or banned.
    assert!(hub.contains("pub(crate) fn admin_mutate("));
    assert!(hub.contains("if !self.server_ops.contains(&actor_identity)"));
    assert!(hub.contains("fn require_registered_admin_room("));
    assert!(hub.contains("\"A server operator cannot be removed through a channel role\""));
    assert!(hub.contains("\"A server operator cannot be banned from a channel\""));
    assert!(hub.contains("\"A server operator cannot be kicked\""));
    assert!(hub.contains("\"A server operator cannot be banned from the hub\""));
    assert!(hub.contains("\"Invitations require an invite-only or join-key channel\""));

    // Local actions write only private evidence for their moderation/trust
    // intent; they do not fabricate a link-scoped Activity transition.
    let local_evidence = hub
        .split("fn note_admin_moderated")
        .nth(1)
        .and_then(|tail| tail.split("fn broadcast_admin_topic").next())
        .expect("local owner evidence helpers");
    assert!(local_evidence.contains("self.push_evidence("));
    assert!(!local_evidence.contains("self.events.push"));

    // The actor applies the intent, flushes its complete SQLite projection,
    // publishes state, and only then acknowledges with a fresh owner model.
    let run_hub = hub
        .split("async fn run_hub(")
        .nth(1)
        .and_then(|tail| tail.split("/// Every hub event").next())
        .expect("hub service loop");
    let applies = run_hub
        .find("core.admin_mutate(actor_identity, mutation, &mut out)")
        .expect("actor applies typed mutation");
    let flushes = run_hub
        .find("let persisted = flush_sends")
        .expect("actor flushes mutation");
    let replies = run_hub
        .find("if let Some((result_tx, result)) = admin_reply")
        .expect("actor replies after flush");
    let sends = run_hub
        .find("result_tx.send(result)")
        .expect("actor sends mutation result");
    assert!(applies < flushes && flushes < replies && replies < sends);
    assert!(run_hub.contains("ADMIN_ERROR_REGISTRY_UNAVAILABLE"));
    assert!(
        hub.contains("const ADMIN_ERROR_REGISTRY_UNAVAILABLE: &str = \"registry_unavailable\";")
    );
    assert!(run_hub.contains("Ok(()) => Ok(core.admin_snapshot())"));
    assert!(hub.contains("async fn flush_sends("));
    assert!(hub.contains(") -> bool {"));
}

#[test]
fn channel_hub_shutdown_acknowledges_complete_teardown() {
    let root = repo_root();
    let hub = read_source(root.join("crates/ratspeak-runtime/src/channel_hub.rs"))
        .expect("channel hub runtime");
    let run_hub = hub
        .split("async fn run_hub(")
        .nth(1)
        .and_then(|tail| tail.split("/// Every hub event").next())
        .expect("hub service loop");

    let captures_ack = run_hub
        .find("shutdown_ack = Some(result_tx)")
        .expect("shutdown request captures its acknowledgement");
    let final_flush = run_hub
        .find("core.flush_dirty_last_used(&mut final_out)")
        .expect("final registry flush");
    let closes_destination = run_hub
        .find("registration.close().await")
        .expect("destination teardown");
    let sends_ack = run_hub
        .find("if let Some(result_tx) = shutdown_ack")
        .expect("completed teardown acknowledgement");

    assert!(captures_ack < final_flush);
    assert!(final_flush < closes_destination);
    assert!(closes_destination < sends_ack);
}

#[test]
fn activity_lxmf_progress_is_typed_and_content_free() {
    let root = repo_root();
    let runtime = read_source(root.join("crates/ratspeak-runtime/src/lib.rs"))
        .expect("runtime Activity adapter");
    let lxmf = read_source(root.join("crates/ratspeak-runtime/src/lxmf.rs")).expect("LXMF adapter");

    let progress_adapter = runtime
        .split("fn lxmf_progress_activity_step(")
        .nth(1)
        .and_then(|tail| tail.split("#[cfg(test)]").next())
        .expect("typed LXMF Activity adapter");
    assert!(progress_adapter.contains("update.kind"));
    assert!(progress_adapter.contains("update.event_method"));
    assert!(progress_adapter.contains("update.delivery_representation"));
    assert!(!progress_adapter.contains("update.step"));
    assert!(!progress_adapter.contains("update.reason"));
    assert!(!progress_adapter.contains("from_code(update.method)"));
    assert!(runtime.contains("lxmf_progress_supersedes_state"));
    let method_policy = runtime
        .split("fn polled_delivery_method_override(")
        .nth(1)
        .and_then(|tail| tail.split("fn lxmf_step_starts_delivery_timeout").next())
        .expect("polled delivery method policy");
    assert!(method_policy.contains("\"propagating\" | \"propagated\" => Some(\"propagated\")"));
    assert!(method_policy.contains("\"delivered\" if has_packet_proof => Some(\"opportunistic\")"));
    let persist_loop = runtime
        .split("let mut persisted:")
        .nth(1)
        .and_then(|tail| {
            tail.split("for (msg_id, new_state, method, failure) in &persisted")
                .next()
        })
        .expect("persist-before-emit delivery loop");
    let selected = persist_loop
        .find("polled_delivery_method_override(")
        .unwrap();
    let method_write = persist_loop
        .find("db::update_message_delivery_method(")
        .unwrap();
    let state_write = persist_loop.find("db::update_message_state(").unwrap();
    // A game move, which has no row, is accepted before the row writes.
    let game_move = persist_loop.find("A game move has no message row").unwrap();
    let accepted = persist_loop.rfind("persisted.push(").unwrap();
    assert!(selected < game_move && game_move < method_write);
    assert!(
        selected < method_write && method_write < state_write && state_write < accepted,
        "persist fallback or actual late-proof method before the accepted UI/Activity emission"
    );
    // Whether a failed send waits is decided in one place, for the tick's
    // failures and the watchdog's orphans and for nothing else.
    let settle = persist_loop.find("db::settle_failure(").unwrap();
    assert!(method_write < settle && settle < accepted);
    let decisions = runtime
        .split("db::settle_failure(")
        .skip(1)
        .map(|call| {
            let end = call.find("OutboundState::").expect("the final state") + 24;
            call[..end].split_whitespace().collect::<String>()
        })
        .collect::<Vec<_>>();
    assert_eq!(
        decisions,
        [
            "&p,&msg_id_for_db,&identity_for_db,reason.can_wait(),keep_trying,settled_at,OutboundState::Failed,",
            "&p,msg_id,&identity_id,orphaned.can_wait(),keep_trying,settled_at,OutboundState::Timeout,",
        ]
    );
    assert!(runtime.contains("let keep_trying = tick_state.lxmf_keep_trying_enabled();"));
    assert!(runtime.contains("let keep_trying = state.lxmf_keep_trying_enabled();"));
    for file in ["lxmf.rs", "messaging.rs", "propagation.rs", "state.rs"] {
        let source = read_source(root.join("crates/ratspeak-runtime/src").join(file)).expect(file);
        assert!(!source.contains("settle_failure("), "{file}");
    }
    assert!(runtime.contains("producer::LxmfDeliveryState::Propagating"));
    assert!(runtime.contains("producer::LxmfDeliveryState::Propagated"));

    for typed_field in [
        "pub kind: LxmfDeliveryProgressKind",
        "pub event_method: LxmfDeliveryProgressMethod",
        "pub delivery_representation: LxmfDeliveryProgressRepresentation",
    ] {
        assert!(lxmf.contains(typed_field));
    }
}

#[test]
fn privacy_announce_usage_setting_is_wired() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    assert!(index.contains("data-settings-title=\"Privacy and blocking\""));
    assert!(index.contains("Blocked people, spam, and links"));
    assert!(index.contains("Announce Ratspeak features"));
    assert!(index.contains("Tells others you can play games and take calls."));
    assert!(index.contains(
        "id=\"announce-ratspeak-usage-toggle\" aria-labelledby=\"announce-ratspeak-usage-toggle-label\" aria-describedby=\"announce-ratspeak-usage-toggle-desc\" checked"
    ));

    let settings_js =
        read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    assert!(settings_js.contains("api_app_settings"));
    assert!(settings_js.contains("set_announce_ratspeak_usage"));
    assert!(settings_js.contains("auto_announce_interval"));
    assert!(settings_js.contains("announce_ratspeak_usage"));

    let interfaces_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    assert!(interfaces_rs.contains("pub async fn api_app_settings"));
    assert!(interfaces_rs.contains("\"auto_announce_interval\""));
    assert!(interfaces_rs.contains("\"announce_ratspeak_usage\""));
    assert!(interfaces_rs.contains("db::try_set_setting(&p, \"announce_ratspeak_usage\""));

    let tauri_lib = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri lib");
    assert!(tauri_lib.contains("api_app_settings"));
    assert!(tauri_lib.contains("set_announce_ratspeak_usage"));

    let system_rs =
        read_source(root.join("crates/ratspeak-tauri/src/commands/system.rs")).expect("system");
    let reset_body = rust_function_block(&system_rs, "api_reset_database");
    assert!(!reset_body.contains("\"settings\""));
}

#[test]
fn android_ble_rnode_auto_resume_is_persisted_adapter_aware_and_single_owned() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    let settings = read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    let health = read_source(root.join("dashboard/static/js/health.js")).expect("health js");
    let interfaces = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interface commands");
    let state =
        read_source(root.join("crates/ratspeak-runtime/src/state.rs")).expect("runtime state");
    let platform = read_source(root.join("crates/ratspeak-runtime/src/mobile_platform.rs"))
        .expect("mobile platform");
    let native = read_source(root.join("src-tauri/src/mobile_native.rs")).expect("native bridge");
    let kotlin_root = root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android");
    let supervisor = read_source(kotlin_root.join("RatspeakBleRnodeSupervisor.kt"))
        .expect("BLE RNode supervisor");
    let gatt =
        read_source(kotlin_root.join("RatspeakBleGatt.kt")).expect("BLE RNode physical generation");
    let native_bridge =
        read_source(kotlin_root.join("RatspeakNativeBridge.kt")).expect("Android native bridge");

    let general_panel = index
        .split("id=\"panel-settings-general\"")
        .nth(1)
        .and_then(|tail| tail.split("id=\"panel-settings-appearance\"").next())
        .expect("General settings panel");
    let network_panel = index
        .split("id=\"panel-settings-network\"")
        .nth(1)
        .and_then(|tail| tail.split("id=\"panel-settings-offline-inbox\"").next())
        .expect("Network settings panel");
    assert!(network_panel.contains("id=\"settings-row-android-rnode-auto-resume\" hidden"));
    assert!(!general_panel.contains("settings-row-android-rnode-auto-resume"));
    assert!(network_panel.contains("Reconnect radios"));
    assert!(network_panel.contains("Reconnects Bluetooth radios on their own."));
    assert!(settings.contains("androidRnodeAutoResumeRow.hidden = !isAndroid();"));
    assert!(settings.contains("set_android_ble_rnode_auto_resume"));
    assert!(health.contains("auto_resume_disabled: 'Reconnect paused'"));

    assert!(interfaces.contains("pub async fn set_android_ble_rnode_auto_resume"));
    assert!(interfaces.contains("db::try_set_setting(&p, \"android_ble_rnode_auto_resume\""));
    assert!(interfaces.contains("bridge.set_android_ble_rnode_auto_resume(enabled)"));
    assert!(state.contains(".unwrap_or(true);"));
    assert!(state.contains("android_ble_rnode_auto_resume: AtomicBool"));
    assert!(platform.contains("fn set_android_ble_rnode_auto_resume(&self, _enabled: bool)"));
    assert!(native.contains("fn set_android_ble_rnode_auto_resume(&self, enabled: bool)"));
    assert!(native_bridge.contains("fun setBleRnodeAutoResume(enabled: Boolean)"));

    assert!(supervisor.contains("private val autoResume = AtomicBoolean(true)"));
    assert!(supervisor.contains("private fun waitForBluetooth(entry: Entry)"));
    assert!(supervisor.contains("bluetoothEnabled(entry.context) == false"));
    assert!(supervisor.contains("finishTerminal(entry, FAILURE_AUTO_RESUME_DISABLED)"));
    assert!(supervisor.contains("physical.disconnect(graceful = false)"));
    assert!(!supervisor.contains("BluetoothAdapter.ACTION_STATE_CHANGED"));
    assert!(!supervisor.contains("Thread.sleep(slice)"));
    assert!(gatt.contains("BluetoothAdapter.ACTION_STATE_CHANGED"));
    assert!(gatt.contains("onAdapterUnavailable(state)"));
    assert!(gatt.contains("running.set(false)"));
    assert!(gatt.contains("closeBridgeClient()"));
}

/// Android 13 and older drop a second queued GATT command without a callback,
/// so setup runs one command at a time and asks for the MTU last.
#[test]
fn android_ble_rnode_setup_serializes_gatt_and_requests_mtu_last() {
    let root = repo_root();
    let kotlin_root = root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android");
    let gatt =
        read_source(kotlin_root.join("RatspeakBleGatt.kt")).expect("BLE RNode physical generation");

    let setup = gatt
        .split("private fun openGattBridge(")
        .nth(1)
        .and_then(|tail| tail.split("private fun negotiateMtu()").next())
        .expect("GATT setup");
    let discover = setup
        .find("discoverServicesWithLatch(15)")
        .expect("discovery");
    let subscribe = setup.find("writeDescriptorCompat(").expect("CCCD write");
    let mtu = setup.find("negotiateMtu()").expect("MTU request");
    assert!(discover < subscribe && subscribe < mtu);
    assert_eq!(setup.matches("negotiateMtu()").count(), 1);
    assert!(
        setup.contains(
            "if (discovery == DiscoveryResult.FAILED) gatt?.let { refreshGattCache(it) }"
        )
    );

    let negotiate = gatt
        .split("private fun negotiateMtu()")
        .nth(1)
        .and_then(|tail| tail.split("private fun requestMtuOnMain()").next())
        .expect("MTU negotiation");
    // An unanswered request may still be queued; it is never reissued.
    assert!(negotiate.contains(
        "Log.w(TAG, \"MTU response timed out; not reissuing a request that may still be queued\")\n                    return"
    ));
}

#[test]
fn android_ble_product_state_waits_for_exact_protocol_readiness() {
    let root = repo_root();
    let kotlin_root = root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android");
    let supervisor = read_source(kotlin_root.join("RatspeakBleRnodeSupervisor.kt"))
        .expect("BLE RNode supervisor");
    let native_bridge =
        read_source(kotlin_root.join("RatspeakNativeBridge.kt")).expect("Android native bridge");
    let native = read_source(root.join("src-tauri/src/mobile_native.rs")).expect("native JNI");
    let ble =
        read_source(root.join("crates/ratspeak-tauri/src/commands/ble.rs")).expect("BLE commands");
    let activity = read_source(root.join("crates/ratspeak-runtime/src/rnode_activity.rs"))
        .expect("RNode activity monitor");
    let state =
        read_source(root.join("crates/ratspeak-runtime/src/state.rs")).expect("runtime state");
    let health = read_source(root.join("dashboard/static/js/health.js")).expect("health js");
    let events =
        read_source(root.join("dashboard/static/js/tauri_events.js")).expect("frontend events");

    assert!(native_bridge.contains("const val BLE_WAITING_FOR_RADIO = 1"));
    assert!(native_bridge.contains("const val BLE_INITIALIZING = 3"));
    assert!(!native_bridge.contains("BLE_RECONNECTING"));
    assert!(!native_bridge.contains("BLE_CONNECTED"));
    assert!(supervisor.contains("publishInitializing(entry, physical.linkLimited())"));
    assert!(supervisor.contains("RatspeakNativeBridge.BLE_WAITING_FOR_RADIO"));
    assert!(!supervisor.contains("RatspeakNativeBridge.BLE_CONNECTED"));
    assert!(native.contains("1 => \"waiting_for_radio\""));
    assert!(native.contains("_ => \"initializing\""));
    assert!(!native.contains("_ => \"connected\""));
    let saved_startup = ble
        .split("if saved_startup {")
        .nth(1)
        .and_then(|tail| {
            tail.split("// Keep cancellation/replacement responsive")
                .next()
        })
        .expect("saved Android BLE startup branch");
    assert!(!saved_startup.contains("publish_mobile_hardware_state"));

    assert!(activity.contains("should_publish_android_ble_connected"));
    assert!(activity.contains("publish_ready_android_ble_hardware_state_for_rnode_observation"));
    assert!(state.contains("publish_ready_android_ble_hardware_state_for_rnode_observation"));
    assert!(
        state
            .matches("rns.handle.rnode_runtime(interface_id).is_err()")
            .count()
            >= 2
    );
    assert!(state.contains("readiness.get(&interface_id).copied() != Some(true)"));
    assert!(state.contains("transition_android_ble_cache_to_connected"));
    assert!(state.contains("Some(\"initializing\") =>"));
    assert!(
        activity.contains("android_ble_ready_publication_requires_the_active_registry_generation")
    );
    assert!(health.contains("waiting_for_radio: 'Waiting for radio'"));
    assert!(health.contains("initializing: 'Initializing'"));
    // A failed radio offers Retry in its detail.
    let network_view =
        read_source(root.join("dashboard/static/js/network_view.js")).expect("network view");
    assert!(network_view.contains("retry: state === 'failed' || (ble && state === 'disabled')"));
    // A retrying or conflicting radio can always be paused, which releases its
    // native owner; no BLE state replaces Pause with a disabled label.
    assert!(!health.contains("label: 'Connecting…'"));
    assert!(!health.contains("label: 'Radio conflict'"));
    assert!(events.contains("waiting_for_radio: 'Waiting for radio...'"));
    assert!(events.contains("initializing: 'Initializing RNode...'"));
}

#[test]
fn android_ble_rejected_settings_release_the_bridge_and_resume_keeps_retrying() {
    let root = repo_root();
    let ble =
        read_source(root.join("crates/ratspeak-tauri/src/commands/ble.rs")).expect("BLE commands");
    let interfaces = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interface commands");
    let readiness = read_source(root.join("crates/ratspeak-tauri/src/commands/rnode_readiness.rs"))
        .expect("RNode readiness");
    let status = read_source(root.join("crates/ratspeak-runtime/src/rnode_status.rs"))
        .expect("RNode row status");
    let health = read_source(root.join("dashboard/static/js/health.js")).expect("health js");

    // A radio that rejects its settings releases its native bridge and names
    // the setting on the supervisor-owned path.
    let saved = ble
        .split("if saved_startup {")
        .nth(1)
        .and_then(|tail| {
            tail.split("// Keep cancellation/replacement responsive")
                .next()
        })
        .expect("saved Android BLE startup branch");
    assert!(saved.contains("watch_android_ble_rnode_rejection("));
    assert!(ble.contains("RNodeRuntimeReason::ConfigurationRejected"));
    assert!(
        readiness
            .contains("RnodeReadinessFailure::ConfigurationRejected(last.configuration_rejection)")
    );
    for reason in [
        "rejected_tx_power",
        "rejected_frequency",
        "rejected_bandwidth",
        "unsupported_firmware",
        "rejected_settings",
    ] {
        assert!(status.contains(&format!("\"{reason}\"")), "{reason}");
        assert!(health.contains(&format!("{reason}: '")), "{reason} label");
    }

    // Resume and edit never pause or revert a radio that is merely away.
    let editable_ble = interfaces
        .split("// A resumed or edited radio is owned like a saved one")
        .nth(1)
        .and_then(|tail| {
            tail.split("#[cfg(all(feature = \"ble\", not(target_os = \"android\")))]")
                .next()
        })
        .expect("Android BLE editable branch");
    assert!(editable_ble.contains("start_native_ble_rnode("));
    assert!(editable_ble.contains("true,\n"));
    assert!(editable_ble.contains("InterfaceSpawnOutcome::starting("));
    assert!(!editable_ble.contains(".await"));
}

#[test]
fn android_ble_retry_reasons_reach_the_user_and_bond_loss_stops_retries() {
    let root = repo_root();
    let kotlin_root = root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android");
    let supervisor = read_source(kotlin_root.join("RatspeakBleRnodeSupervisor.kt"))
        .expect("BLE RNode supervisor");
    let gatt =
        read_source(kotlin_root.join("RatspeakBleGatt.kt")).expect("BLE RNode physical generation");
    let activity = read_source(kotlin_root.join("MainActivity.kt")).expect("main activity");
    let native = read_source(root.join("src-tauri/src/mobile_native.rs")).expect("native JNI");
    let health = read_source(root.join("dashboard/static/js/health.js")).expect("health js");
    let events =
        read_source(root.join("dashboard/static/js/tauri_events.js")).expect("frontend events");
    let modals = read_source(root.join("dashboard/static/js/modals.js")).expect("modals js");

    // Each retryable physical failure crosses JNI as its own closed reason,
    // including on the next connecting attempt, and renders distinctly.
    for code in ["not_reachable", "link_lost", "service_missing"] {
        assert!(
            native.contains(&format!("\"{code}\" => \"{code}\"")),
            "{code}"
        );
        assert!(health.contains(&format!("{code}: {{")), "{code} help");
        assert!(health.contains(&format!("{code}: '")), "{code} label");
    }
    assert!(supervisor.contains("RatspeakBleGatt.FAILURE_NOT_REACHABLE,"));
    assert!(
        supervisor
            .contains("publishState(entry, RatspeakNativeBridge.BLE_CONNECTING, lastFailure)")
    );
    assert!(native.contains("let reason = if state_code == 3 {"));

    // A rejected pairing stops at the first evidence instead of re-prompting.
    assert!(gatt.contains("ACTION_KEY_MISSING, BluetoothDevice.ACTION_PAIRING_REQUEST -> true"));
    assert!(gatt.contains("if (bondLossObserved.get()) break"));
    assert!(gatt.contains("RatspeakMobilePolicy.classifyBleSetupFailure("));

    // A permission grant or a return to the app ends the backoff wait.
    assert!(activity.contains("if (granted) RatspeakBleRnodeSupervisor.wake()"));
    assert_eq!(
        activity
            .matches("RatspeakBleRnodeSupervisor.wake()")
            .count(),
        2
    );
    assert!(supervisor.contains("if (retryNow.getAndSet(false)) return RetryWaitOutcome.WOKEN"));
    // A wake that predates the wait must not skip it.
    assert!(supervisor.contains(
        "// Only a wake during this wait may end it early.\n        retryNow.set(false)"
    ));
    // After a short direct burst a radio that is away is awaited in the
    // background; a wake tries it directly instead.
    assert!(supervisor.contains("RatspeakMobilePolicy.bleWaitsInBackground(retry)"));
    assert!(supervisor.contains("physical.connect(entry.address, background)"));
    assert!(supervisor.contains("?.cancelBackgroundConnect()"));
    assert!(supervisor.contains("forceDirect = woken"));
    // Only a wait that expired or was woken skips the backoff; any other
    // failure, such as a radio that connects but fails setup, backs off.
    assert!(
        supervisor.contains("val waited = background && physical.backgroundWaitedWithoutRadio()")
    );
    assert!(supervisor.contains("if (waited && bluetoothEnabled(entry.context) != false &&"));

    // Native connect phases reach only the BLE add/edit dialog.
    assert!(activity.contains("window._onBleConnectProgress($payload)"));
    assert!(events.contains("window._onBleConnectProgress = function(progress)"));
    assert!(events.contains("pd.bleRnode && pd.isOpen()"));
    assert!(modals.contains("window._activeProgressDialog.bleRnode = true;"));
    // A paused or stat-less radio never reads as connected.
    let network_view =
        read_source(root.join("dashboard/static/js/network_view.js")).expect("network view");
    assert!(network_view.contains("var online = live ? live.online !== false : false;"));
    assert!(network_view.contains(
        "var status = a.paused ? (off.indexOf(name) !== -1 ? 'off' : 'paused') : (online ? 'up' : 'pending');"
    ));
}

#[test]
fn incoming_lxmf_limit_setting_is_normal_default_on_and_backend_authoritative() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    assert!(index.contains("Limit incoming messages to 1 MB"));
    assert!(index.contains(
        "id=\"lxmf-limit-1mb-toggle\" aria-labelledby=\"lxmf-limit-1mb-toggle-label\" aria-describedby=\"lxmf-limit-1mb-toggle-desc\" checked"
    ));

    let settings = read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    assert!(settings.contains("data.lxmf_limit_1mb"));
    assert!(settings.contains("RS.invoke('set_lxmf_limit_1mb', { enabled: enabled })"));

    let interfaces = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    assert!(interfaces.contains("pub async fn set_lxmf_limit_1mb"));
    assert!(interfaces.contains("db::get_setting(&p, \"lxmf_limit_1mb\")"));
    assert!(interfaces.contains("state.set_lxmf_limit_1mb_enabled(enabled)"));

    let tauri_lib = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri lib");
    assert!(tauri_lib.contains("set_lxmf_limit_1mb"));
}

#[test]
fn keep_trying_is_default_on_and_one_switch_reaches_every_consumer() {
    let root = repo_root();
    let source = |path: &str| read_source(root.join(path)).unwrap_or_else(|_| panic!("{path}"));
    let index = source("dashboard/index.html");
    let row = index.find(">Keep trying to send</span>").expect("the row");
    assert!(index.contains(
        "<span class=\"ui-prop-desc\" id=\"lxmf-keep-trying-toggle-desc\">Retries a failed message for up to 24 hours.</span>"
    ));
    assert!(index.contains(
        "id=\"lxmf-keep-trying-toggle\" aria-labelledby=\"lxmf-keep-trying-toggle-label\" aria-describedby=\"lxmf-keep-trying-toggle-desc\" checked"
    ));
    let general = index
        .find("id=\"panel-settings-general\"")
        .expect("the General panel");
    let limit = index
        .find(">Limit incoming messages to 1 MB</span>")
        .expect("the 1 MB row");
    assert!(
        general < row && row < limit,
        "in General, above the 1 MB row"
    );
    assert_eq!(
        index[row..limit].matches("class=\"ui-prop\"").count(),
        1,
        "directly above it"
    );

    let settings = source("dashboard/static/js/settings.js");
    assert!(settings.contains("keepTryingToggle.checked = !!data.lxmf_keep_trying;"));
    assert!(settings.contains("RS.invoke('set_lxmf_keep_trying', { enabled: enabled })"));

    // Absent means on, read once at start.
    let state = source("crates/ratspeak-runtime/src/state.rs");
    assert!(state.contains(
        "crate::db::get_setting(&db, \"lxmf_keep_trying\").is_none_or(|value| value != \"false\");"
    ));
    assert!(state.contains("lxmf_keep_trying: AtomicBool::new(initial_lxmf_keep_trying),"));

    // The command stores the choice, then one function applies it everywhere.
    let interfaces = source("crates/ratspeak-tauri/src/commands/interfaces.rs");
    assert!(interfaces.contains("pub async fn set_lxmf_keep_trying("));
    let stored = interfaces
        .find("\"lxmf_keep_trying\",\n            if enabled { \"true\" } else { \"false\" },")
        .expect("the choice is stored");
    let applied = interfaces
        .find("ratspeak_runtime::set_lxmf_keep_trying(&st, enabled)")
        .expect("the choice is applied");
    assert!(stored < applied);
    assert!(interfaces.contains("\"lxmf_keep_trying\": state.lxmf_keep_trying_enabled(),"));
    let gate = source("crates/ratspeak-tauri/src/invoke_gate.rs");
    assert_eq!(gate.matches("\"set_lxmf_keep_trying\",").count(), 2);
    assert!(
        source("src-tauri/src/lib.rs")
            .contains("ratspeak_tauri::commands::interfaces::set_lxmf_keep_trying,")
    );

    // The manager hears of it at once, under the lock a wake claims under,
    // and what waits ends there too.
    let runtime = source("crates/ratspeak-runtime/src/lib.rs");
    let switch = runtime
        .split("pub fn set_lxmf_keep_trying(")
        .nth(1)
        .and_then(|tail| tail.split("\n}\n").next())
        .expect("the switch");
    let order = [
        "let mut lxmf = state.lxmf.lock().ok();",
        "state.set_lxmf_keep_trying_enabled(enabled);",
        "manager.keep_trying = enabled;",
        "db::fail_all_waiting(&state.db)?",
        "drop(lxmf);",
        "\"reason\": \"keep_trying_off\",",
    ]
    .map(|step| switch.find(step).unwrap_or_else(|| panic!("{step}")));
    assert!(order.is_sorted());
    assert!(!switch.contains("\"destination\""), "no notice is given");

    // Every reader takes it from the one place.
    let messaging = source("crates/ratspeak-tauri/src/commands/messaging.rs");
    for (file, reader) in [
        (
            &runtime,
            "let keep_trying = tick_state.lxmf_keep_trying_enabled();",
        ),
        (
            &runtime,
            "let keep_trying = state.lxmf_keep_trying_enabled();",
        ),
        (&runtime, "keep_trying: state.lxmf_keep_trying_enabled(),"),
        (
            &runtime,
            "mgr.keep_trying = state.lxmf_keep_trying_enabled();",
        ),
        (&state, "if !self.lxmf_keep_trying_enabled() {"),
        (
            &messaging,
            "send == InboxSend::Stored && state.lxmf_keep_trying_enabled(),",
        ),
        (&messaging, "if !state.lxmf_keep_trying_enabled() {"),
    ] {
        assert!(file.contains(reader), "{reader}");
    }
}

/// The engine runs inside the tick that already runs, and reads nothing
/// stored while no message waits.
#[test]
fn the_wake_engine_has_no_clock_of_its_own_and_is_told_of_each_waiting_message() {
    let root = repo_root();
    let source = |path: &str| read_source(root.join(path)).unwrap_or_else(|_| panic!("{path}"));
    let engine = source("crates/ratspeak-runtime/src/lxmf/waiting.rs");
    let engine = engine
        .split("\n#[cfg(test)]\nmod ")
        .next()
        .expect("production code");
    for own in [
        "tokio",
        "spawn",
        "thread",
        "sleep",
        "interval",
        "Instant",
        "SystemTime",
        "notify",
    ] {
        assert!(!engine.contains(own), "{own}");
    }

    // Each place that leaves a message waiting says so; the start looks once.
    let runtime = source("crates/ratspeak-runtime/src/lib.rs");
    let squeezed = runtime.split_whitespace().collect::<String>();
    for told in [
        "ifstate==OutboundState::Waiting.as_str(){tick_state.note_waiting_row();}",
        "ifsettled.state==OutboundState::Waiting{state.note_waiting_row();}",
        "letwaiting=db::has_waiting(&p,&identity_id);",
        "ifwaiting{state.note_waiting_row();}",
        "waiting_written:state.take_waiting_written(),",
    ] {
        assert!(squeezed.contains(told), "{told}");
    }
    let manager = source("crates/ratspeak-runtime/src/lxmf.rs");
    assert!(manager.contains("self.wakes.note_waiting(held.is_some());"));
}

#[test]
fn activity_identity_protection_is_default_on_durable_and_event_scoped() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    let settings = read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    let activity = read_source(root.join("dashboard/static/js/activity.js")).expect("activity js");
    let interfaces = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    let tauri_lib = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri lib");

    assert!(index.contains("Protect Activity identities"));
    assert!(index.contains(
        "id=\"settings-activity-identity-protection-toggle\" aria-labelledby=\"settings-activity-identity-protection-toggle-label\" aria-describedby=\"settings-activity-identity-protection-toggle-desc\" checked"
    ));
    assert!(settings.contains("set_activity_identity_protection"));
    assert!(settings.contains("adoptActivityIdentityProtectionFromBackend"));
    assert!(activity.contains("function activityRevealEvent(event)"));
    assert!(activity.contains("activityIdentityProtectionEnabled = true"));
    assert!(!activity.contains("activityRevealField(event, 'destination');"));
    assert!(interfaces.contains("pub async fn set_activity_identity_protection"));
    assert!(interfaces.contains("\"activity_identity_protection\""));
    assert!(interfaces.contains(".is_none_or(|value| value != \"false\")"));
    assert!(tauri_lib.contains("set_activity_identity_protection"));
}

#[test]
fn text_scale_presets_are_durable_and_backend_validated() {
    let root = repo_root();
    let settings = read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    let scale = read_source(root.join("dashboard/static/js/text_scale.js")).expect("scale js");
    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    let views_css = read_source(root.join("dashboard/static/css/10-views.css")).expect("views css");
    let interfaces = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    let tauri_lib = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri lib");

    assert!(settings.contains("RS.invoke('set_text_scale'"));
    assert!(settings.contains("data.text_scale_percent"));
    assert!(scale.contains("var MAX = 150"));
    assert!(interfaces.contains("pub async fn set_text_scale"));
    assert!(interfaces.contains("\"text_scale_percent\""));
    assert!(interfaces.contains("(percent.clamp(90, 150) + 5) / 10 * 10"));
    assert!(tauri_lib.contains("set_text_scale"));
    assert!(index.contains("/static/style.css?v=ui-20260924-4"));
    // Choice tiles stack under their label, so larger text never squeezes them.
    let settings_css = read_source(root.join("dashboard/static/css/10-network-settings.css"))
        .expect("settings css");
    assert!(settings_css.contains(".ui-prop.settings-prop-stack { flex-direction: column;"));
    assert!(
        index.contains(r#"<div class="ui-prop settings-prop-stack" id="theme-family-picker">"#)
    );
    assert!(!views_css.contains(".settings-theme-family-row"));
}

#[test]
fn appearance_families_are_durable_validated_and_native_aware() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    let theme = read_source(root.join("dashboard/static/js/theme.js")).expect("theme js");
    let settings = read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    let interfaces = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    let tauri_lib = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri lib");
    let android = read_source(
        root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt"),
    )
    .expect("Android activity");

    assert!(index.contains("id=\"theme-family-grid\""));
    assert!(index.contains("id=\"theme-toggle\""));
    for family in [
        "ratspeak",
        "nord",
        "everforest",
        "gruvbox",
        "catppuccin",
        "rose-pine",
    ] {
        assert!(theme.contains(&format!("id: '{family}'")));
        assert!(interfaces.contains(&format!("\"{family}\" => Some(\"{family}\")")));
    }
    // The settings payload is committed over the page default, so both must agree.
    assert!(theme.contains("var DEFAULT_FAMILY = 'nord';"));
    assert!(interfaces.contains(r#"const DEFAULT_THEME_FAMILY: &str = "nord";"#));
    assert!(theme.contains("data-theme-family"));
    assert!(theme.contains("data-theme-preference"));
    assert!(theme.contains("ratspeak-theme-changed"));
    assert!(theme.contains("'rs-theme-family'"));
    assert!(!settings.contains("label.title = family.name"));
    assert!(settings.contains("name.textContent = family.name;"));
    assert!(theme.contains("if (value === 'solarized') return 'everforest'"));
    assert!(settings.contains("RS.invoke('set_appearance'"));
    assert!(settings.contains("data.theme_family"));
    assert!(settings.contains("data.theme_mode"));
    assert!(interfaces.contains("pub async fn set_appearance"));
    assert!(interfaces.contains("db::try_set_settings("));
    assert!(interfaces.contains("\"solarized\" => Some(\"everforest\")"));
    assert!(interfaces.contains("pub fn set_native_theme"));
    assert!(tauri_lib.contains("set_appearance"));
    assert!(tauri_lib.contains("set_native_theme"));
    assert!(interfaces.contains("\"auto\" => Ok(None)"));
    assert!(interfaces.contains(".set_theme(native_theme)"));
    assert!(!interfaces.contains(".set_theme(Some(native_theme))"));
    assert!(theme.contains("syncNativeMode(preference, mode)"));
    assert!(theme.contains("__RATSPEAK_NATIVE_THEME_AUTO__ === false ? mode : preference"));
    assert!(tauri_lib.contains("__RATSPEAK_NATIVE_THEME_AUTO__ = true"));
    assert!(tauri_lib.contains("__RATSPEAK_NATIVE_THEME_AUTO__ = false"));
    assert!(android.contains("fun setColorMode(mode: String)"));
    assert!(android.contains("applySystemBarColorMode(mode)"));
}

#[test]
fn mobile_shells_advertise_platform_appropriate_orientations() {
    let root = repo_root();
    let manifest = read_source(root.join("src-tauri/gen/android/app/src/main/AndroidManifest.xml"))
        .expect("android manifest");
    let ios_info = read_source(root.join("src-tauri/gen/apple/ratspeak_iOS/Info.plist"))
        .expect("iOS Info.plist");
    let ios_project =
        read_source(root.join("src-tauri/gen/apple/project.yml")).expect("iOS project source");

    assert!(manifest.contains("android:screenOrientation=\"portrait\""));
    assert!(manifest.contains("tools:ignore=\"DiscouragedApi,LockedOrientationActivity\""));
    assert!(ios_info.contains("UIInterfaceOrientationPortrait"));
    assert!(ios_info.contains("UIInterfaceOrientationLandscapeLeft"));
    assert!(ios_info.contains("UIInterfaceOrientationLandscapeRight"));
    assert!(ios_project.contains("UISupportedInterfaceOrientations:"));
    assert!(ios_project.contains("UISupportedInterfaceOrientations~ipad:"));
    assert!(ios_project.contains("UIInterfaceOrientationLandscapeLeft"));
    assert!(ios_project.contains("UIInterfaceOrientationLandscapeRight"));
    assert!(ios_project.contains("TARGETED_DEVICE_FAMILY: \"1,2\""));
}

#[test]
fn ble_rnode_runtime_spawns_use_upstream_flow_control_default() {
    let root = repo_root();
    let ble_rs =
        read_source(root.join("crates/ratspeak-tauri/src/commands/ble.rs")).expect("ble commands");
    let interfaces_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");

    let native_blocks = rust_struct_literal_blocks(&ble_rs, "BleRNodeInterfaceConfig");
    assert_eq!(
        native_blocks.len(),
        1,
        "Android native BLE RNode should have one runtime-args block"
    );
    for block in native_blocks {
        assert!(
            block.contains("flow_control: false"),
            "Android native BLE RNode runtime args must preserve upstream flow-control defaults:\n{block}"
        );
    }

    let interface_blocks = rust_struct_literal_blocks(&interfaces_rs, "BleRnodeRuntimeArgs");
    assert_eq!(
        interface_blocks.len(),
        2,
        "interface commands should have editable/add BLE RNode runtime-args blocks"
    );
    for block in interface_blocks {
        assert!(
            block.contains("flow_control: false"),
            "BLE RNode runtime args must preserve upstream flow-control defaults:\n{block}"
        );
    }
}

#[test]
fn all_rnode_creation_paths_use_transport_specific_startup_policy() {
    let root = repo_root();
    let runtime_rs =
        read_source(root.join("crates/ratspeak-runtime/src/rns.rs")).expect("RNS runtime");
    let interfaces_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    let ble_rs =
        read_source(root.join("crates/ratspeak-tauri/src/commands/ble.rs")).expect("BLE commands");
    let default_option = "RNodeStartupOptions::default()";
    let ble_option = "ble_rnode_startup_options()";
    let strict_option = "RNodeStartupOptions::require_capability_admission()";

    let assert_option_calls = |source: &str, call_path: &str, expected: usize, option: &str| {
        let calls = rust_call_blocks(source, call_path);
        assert_eq!(
            calls.len(),
            expected,
            "unexpected exact call count for {call_path}"
        );
        for call in calls {
            assert!(
                call.contains(option),
                "{call_path} must use {option}:\n{call}"
            );
        }
    };

    assert_option_calls(&runtime_rs, "reticulum::init_with_policy", 1, ble_option);
    let configured_startup = rust_call_blocks(&runtime_rs, "reticulum::init_with_policy");
    assert!(configured_startup[0].contains("options"));
    assert!(configured_startup[0].contains("policy"));
    // One failed interface never stops the rest, and none waits for another.
    assert!(runtime_rs.contains("let mut options = InitOptions::default();"));
    for option in [
        "keep_starting_after_interface_failure",
        "start_interfaces_concurrently",
    ] {
        assert!(
            runtime_rs.contains(&format!("options.{option} = true;")),
            "configured start-up must set {option}"
        );
    }
    assert!(
        runtime_rs.contains("RNodeStartupOptions::default().with_persisted_bluetooth_enabled()")
    );
    assert_option_calls(
        &interfaces_rs,
        "rns_runtime::reticulum::spawn_ble_rnode_runtime_observed_with_options",
        2,
        ble_option,
    );
    assert_option_calls(
        &interfaces_rs,
        "rns_runtime::reticulum::spawn_android_usb_rnode_runtime_with_config_and_options",
        2,
        default_option,
    );
    assert_option_calls(
        &interfaces_rs,
        "rns_runtime::reticulum::spawn_rnode_runtime_observed_with_options",
        2,
        default_option,
    );
    assert_option_calls(
        &ble_rs,
        "rns_runtime::reticulum::spawn_ble_rnode_runtime_native_with_config_and_options",
        1,
        ble_option,
    );

    assert_eq!(runtime_rs.matches(default_option).count(), 1);
    assert_eq!(interfaces_rs.matches(default_option).count(), 4);
    assert_eq!(ble_rs.matches(default_option).count(), 0);
    for source in [&runtime_rs, &interfaces_rs, &ble_rs] {
        assert_eq!(
            source.matches(strict_option).count(),
            0,
            "normal Ratspeak startup must not require EEPROM capability admission"
        );
    }

    for legacy_call in ["reticulum::init", "reticulum::init_with_options"] {
        assert!(
            rust_call_blocks(&runtime_rs, legacy_call).is_empty(),
            "legacy RNode startup call remains: {legacy_call}"
        );
    }
    for legacy_call in [
        "rns_runtime::reticulum::spawn_ble_rnode_runtime_observed",
        "rns_runtime::reticulum::spawn_android_usb_rnode_runtime_observed",
        "rns_runtime::reticulum::spawn_rnode_runtime_observed",
    ] {
        assert!(
            rust_call_blocks(&interfaces_rs, legacy_call).is_empty(),
            "legacy RNode spawn call remains: {legacy_call}"
        );
    }
    assert!(
        rust_call_blocks(
            &ble_rs,
            "rns_runtime::reticulum::spawn_ble_rnode_runtime_native_observed",
        )
        .is_empty(),
        "legacy native BLE RNode spawn call remains"
    );
}

#[test]
fn dynamic_rnode_activity_monitors_are_exact_covered_and_ownership_gated() {
    let root = repo_root();
    let readiness = read_source(root.join("crates/ratspeak-tauri/src/commands/rnode_readiness.rs"))
        .expect("RNode readiness adapter");
    let interfaces = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    let ble =
        read_source(root.join("crates/ratspeak-tauri/src/commands/ble.rs")).expect("BLE commands");
    let runtime_monitor = read_source(root.join("crates/ratspeak-runtime/src/rnode_activity.rs"))
        .expect("RNode Activity monitor");
    let runtime_state =
        read_source(root.join("crates/ratspeak-runtime/src/state.rs")).expect("runtime state");
    let runtime_lib =
        read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime poll loop");

    let pending_declaration = runtime_monitor
        .find("pub struct PendingRNodeActivityMonitor")
        .expect("single-use pending monitor seed");
    let pending_attributes = runtime_monitor[..pending_declaration]
        .rsplit("\n\n")
        .next()
        .expect("pending monitor attributes");
    assert!(!pending_attributes.contains("#[derive"));
    assert!(runtime_monitor.contains("origin: RNodeActivityOrigin"));
    assert!(runtime_monitor.contains("state.set_rnode_product_readiness"));
    assert!(runtime_state.contains("rnode_product_readiness:"));
    assert!(runtime_state.contains("pub fn effective_interface_online("));
    let runtime_activation = rust_function_block(&runtime_monitor, "activate");
    assert!(runtime_activation.contains("self.origin"));

    let shared_wait = rust_function_block(&readiness, "await_spawned_rnode_ready");
    let cover = shared_wait
        .find("state.cover_rnode_activity_interface(spawned.interface_id, origin)")
        .expect("exact RNode poll coverage");
    let readiness_wait = shared_wait
        .find(".await_ready(RNODE_READINESS_TIMEOUT)")
        .expect("exact observer readiness wait");
    assert!(cover < readiness_wait, "coverage must precede readiness");
    assert!(shared_wait.contains("if !covered"));
    assert!(shared_wait.contains("RnodeReadyStatsPublicationFailure::SessionReplaced"));
    assert!(
        shared_wait
            .contains("state.set_rnode_product_readiness(spawned.interface_id, origin, true)")
    );
    assert!(shared_wait.contains("PendingRNodeActivityMonitor::new"));
    let ready_set = shared_wait
        .find("state.set_rnode_product_readiness(spawned.interface_id, origin, true)")
        .expect("exact product-ready publication");
    let semantic_revision = shared_wait
        .find("state.bump_announce_interface_revision()")
        .expect("Ready semantic revision");
    let stats_barrier = shared_wait
        .find("publish_exact_ready_stats(state, spawned, origin).await")
        .expect("best-effort authoritative Ready stats barrier");
    let monitor_seed = shared_wait
        .find("PendingRNodeActivityMonitor::new")
        .expect("pre-publication monitor seed");
    assert!(
        readiness_wait < ready_set
            && ready_set < semantic_revision
            && semantic_revision < monitor_seed
            && monitor_seed < stats_barrier,
        "Ready must retain its exact monitor before the best-effort stats barrier"
    );
    assert!(shared_wait.contains("Err(failure) => return Err(failure)"));

    let stats_wait = rust_function_block(&readiness, "publish_exact_ready_stats");
    assert!(stats_wait.contains("TransportQuery::GetInterfaceStats"));
    assert!(stats_wait.contains("handle.query_control("));
    assert!(stats_wait.contains("state.publish_ready_rnode_interface_stats("));
    assert!(readiness.contains("RnodeReadyStatsPublicationFailure::Timeout"));
    assert!(readiness.contains("RnodeReadyStatsPublicationFailure::ObservationLost"));
    assert!(readiness.contains("RnodeReadyStatsPublicationFailure::SessionReplaced"));

    let stats_projection =
        rust_function_block(&runtime_state, "interface_stats_payload_with_readiness");
    assert!(stats_projection.contains("entry.online && product_ready"));
    assert!(
        stats_projection
            .contains("\"rxb\": entry.rx_bytes.saturating_add(entry.filtered_rx_bytes),")
    );
    assert!(stats_projection.contains("\"txb\": entry.tx_bytes"));
    assert_eq!(
        runtime_lib
            .matches("state.interface_stats_payload(&s)")
            .count(),
        2,
        "eager and periodic stats must share the AppState projection"
    );
    assert!(!runtime_lib.contains("\"rxb\": e.rx_bytes"));
    let stats_publish = rust_function_block(&runtime_state, "publish_ready_rnode_interface_stats");
    assert!(stats_publish.contains("entry.id == interface_id && entry.online"));
    assert!(stats_publish.contains("Self::interface_stats_payload_with_readiness"));
    assert!(stats_publish.contains("self.emit_to_all(\"stats_update\", snapshot)"));

    let monitor_loop = rust_function_block(&runtime_monitor, "run_ready_rnode_activity_monitor");
    assert!(monitor_loop.contains("RNodeActivitySignal::Online"));
    assert!(monitor_loop.contains("state.bump_announce_interface_revision()"));

    let owned_wait = rust_function_block(&interfaces, "await_owned_rnode_ready");
    assert!(owned_wait.contains("origin: RNodeActivityOrigin"));
    assert!(owned_wait.contains("await_spawned_rnode_ready(state, spawned, origin)"));

    let editable = rust_function_block(&interfaces, "spawn_editable_interface");
    let add = rust_function_block(&interfaces, "add_lora_interface");
    let editable_contexts =
        rust_call_blocks(editable, "rnode_activity_runtime_context_for_identity");
    assert_eq!(editable_contexts.len(), 1);
    assert!(editable_contexts[0].contains("activity_fence.identity_session_generation()"));
    assert!(editable.contains("(context.handle().clone(), context.origin())"));
    let add_contexts = rust_call_blocks(add, "rnode_activity_runtime_context_for_identity");
    assert_eq!(add_contexts.len(), 3);
    for context in add_contexts {
        assert!(context.contains("activity_fence.identity_session_generation()"));
    }
    // Resume and edit adopt a spawned radio as startup does; add keeps a
    // readiness transaction, except that a serial/TCP port it cannot open yet
    // is adopted and reported at once instead of after the readiness wait.
    assert_eq!(editable.matches("adopt_spawned_rnode(").count(), 3);
    assert_eq!(add.matches("adopt_spawned_rnode(").count(), 1);
    let unopened = add
        .find("unopened_rnode_port_message(&spawned)")
        .expect("add checks for an unopened port");
    let adopted = add.find("adopt_spawned_rnode(").expect("add adopts it");
    let waited = add[unopened..]
        .find("await_owned_rnode_ready(")
        .map(|offset| unopened + offset)
        .expect("add still waits for a port that opened");
    assert!(unopened < adopted && adopted < waited);
    // Every add flow names a rejected setting, a radio that cannot start, or
    // one that never answered.
    assert_eq!(add.matches("error.named_failure()").count(), 3);
    let adopt = rust_function_block(&interfaces, "adopt_spawned_rnode");
    assert!(adopt.contains("state.cover_rnode_activity_interface(spawned.interface_id, origin)"));
    assert!(adopt.contains("ratspeak_runtime::spawn_startup_rnode_activity_monitor("));
    assert!(adopt.contains("teardown_spawned_rnode_exact(handle, spawned)"));
    for (source, expected_waits) in [(editable, 0usize), (add, 3usize)] {
        assert_eq!(
            source.matches("await_owned_rnode_ready(").count(),
            expected_waits
        );
        for call in rust_call_blocks(source, "await_owned_rnode_ready") {
            assert!(call.contains("rnode_activity_origin"));
        }
        for call_path in [
            "rns_runtime::reticulum::spawn_ble_rnode_runtime_observed_with_options",
            "rns_runtime::reticulum::spawn_android_usb_rnode_runtime_with_config_and_options",
            "rns_runtime::reticulum::spawn_rnode_runtime_observed_with_options",
        ] {
            assert_eq!(
                rust_call_blocks(source, call_path).len(),
                1,
                "{call_path} must occur exactly once in each dynamic creation matrix"
            );
        }
    }
    // Android BLE resume/edit start the supervisor-owned radio; no edit or
    // resume path carries a readiness monitor of its own any more.
    assert!(editable.contains("InterfaceSpawnOutcome::starting("));
    assert!(!interfaces.contains("fn started_rnode("));
    assert!(!interfaces.contains("rnode_activity_monitor: Option<PendingRNodeActivityMonitor>"));

    let replace = rust_function_block(&interfaces, "finish_rnode_interface_replace");
    assert_eq!(replace.matches(".activate(").count(), 0);
    assert!(replace.matches("finish_rnode_lifecycle_operation").count() >= 2);
    let resume = rust_function_block(&interfaces, "resume_interface");
    assert_eq!(resume.matches(".activate(").count(), 0);
    assert_eq!(add.matches(".activate(Arc::clone(&st))").count(), 3);
    for (activation, _) in add.match_indices(".activate(Arc::clone(&st))") {
        let nearby = &add[activation.saturating_sub(240)..activation];
        assert!(
            nearby.contains("finish_rnode_lifecycle_operation(&operation_lease)"),
            "monitor activation must immediately follow lifecycle ownership"
        );
    }

    let bridge = rust_function_block(&ble, "apply_ble_rnode_bridge_ready");
    assert_eq!(
        rust_call_blocks(
            bridge,
            "rns_runtime::reticulum::spawn_ble_rnode_runtime_native_with_config_and_options"
        )
        .len(),
        1
    );
    let native_contexts = rust_call_blocks(bridge, "rnode_activity_runtime_context_for_identity");
    assert_eq!(native_contexts.len(), 1);
    assert!(native_contexts[0].contains("activity_fence.identity_session_generation()"));
    assert!(bridge.contains("let rnode_activity_origin = rnode_context.origin()"));
    let native_wait = rust_call_blocks(bridge, "await_spawned_rnode_ready");
    assert_eq!(native_wait.len(), 1);
    assert!(native_wait[0].contains("rnode_activity_origin"));
    let ready_branch = bridge
        .split("Some(Ok(pending_monitor)) => {")
        .nth(1)
        .and_then(|tail| tail.split("Some(Err(failure)) => {").next())
        .expect("native BLE ready branch");
    let terminal_take = ready_branch
        .find("take_initializing_ble_rnode_activity_operation(&activity_operation)")
        .expect("native BLE terminal ownership take");
    let activation = ready_branch
        .find("pending_monitor.activate(Arc::clone(&state_arc))")
        .expect("owned native BLE monitor activation");
    assert!(terminal_take < activation);
    let superseded = ready_branch
        .split("} else {")
        .nth(1)
        .expect("superseded native BLE terminal path");
    assert!(superseded.contains("teardown_spawned_rnode_exact"));
    assert!(!superseded.contains(".activate("));
}

#[test]
fn android_ble_rnode_bridge_retries_writes_and_fallback_detaches() {
    let root = repo_root();
    let gatt =
        read_source(root.join(
            "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakBleGatt.kt",
        ))
        .expect("android BLE GATT bridge");
    let policy = read_source(root.join(
        "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakMobilePolicy.kt",
    ))
    .expect("android BLE mobile policy");

    assert!(gatt.contains("private val RNODE_DETACH_FRAME = byteArrayOf("));
    assert!(gatt.contains("0xC0.toByte(), 0x06, 0x00, 0xC0.toByte()"));
    assert!(gatt.contains("0xC0.toByte(), 0x0A, 0xFF.toByte(), 0xC0.toByte()"));
    assert!(policy.contains("const val RNODE_GATT_ENQUEUE_TIMEOUT_MS = 1_200L"));
    assert!(policy.contains("const val RNODE_GATT_CALLBACK_TIMEOUT_MS = 5_000L"));
    assert!(policy.contains("const val RNODE_GATT_WRITE_PACING_MS = 12L"));
    assert!(gatt.contains("RatspeakMobilePolicy.RNODE_GATT_ENQUEUE_TIMEOUT_MS"));
    assert!(gatt.contains("RatspeakMobilePolicy.RNODE_GATT_CALLBACK_TIMEOUT_MS"));
    assert!(gatt.contains("private fun enqueueBleWriteLocked("));
    assert!(gatt.contains("attempts++"));
    assert!(gatt.contains("Thread.sleep(BLE_WRITE_REJECT_RETRY_MS)"));
    assert!(gatt.contains("Thread.sleep(RatspeakMobilePolicy.RNODE_GATT_WRITE_PACING_MS)"));
    assert!(gatt.contains("RatspeakMobilePolicy.RnodeWriteMode.WITH_RESPONSE"));
    assert!(gatt.contains("NativeBridgeOutboundKissCoalescer("));
    assert!(gatt.contains("NativeBridgeTcpWriter("));
    assert!(gatt.contains("NativeBridgeControlQuiescence("));
    assert!(gatt.contains("writer?.enqueueInbound(record.wire)"));
    assert!(gatt.contains("writer?.enqueueControl(record.wire)"));
    assert!(gatt.contains("observeRustDetachBytes(chunk.wire, 0, chunk.wire.size)"));
    assert!(gatt.contains("sendRnodeDetachFallbackIfNeeded(\"explicit disconnect\")"));
    assert!(gatt.contains("if (rustDetachObserved.get()) return"));
    assert!(gatt.contains("fun forwardClientGenerations(listener: ServerSocket)"));
    assert!(gatt.contains("rustDetachObserved.set(false)"));
    assert!(gatt.contains("detachFrameMatch = 0"));
    assert!(gatt.contains("closeBridgeClient(accepted.socket)"));
    // Rust starts its startup clock only once a generation reaches the radio.
    let attach = gatt
        .find("publishNativeBridgeAttach(accepted.socket)")
        .expect("native bridge attach marker");
    let forward = gatt
        .find("forwardTcpToBle(accepted.input, accepted.socket)")
        .expect("native bridge forwarding");
    assert!(attach < forward);
    assert!(gatt.contains("RatspeakMobilePolicy.nativeBridgeAttachFrame()"));
    // A radio that is away is awaited with Android's background auto-connect.
    assert!(gatt.contains(
        "device.connectGatt(context, background, gattCallback, BluetoothDevice.TRANSPORT_LE)"
    ));
    assert!(gatt.contains("if (waitingInBackground) connectLatch?.countDown()"));
}

#[test]
fn rnode_config_edit_suppresses_next_interface_reannounce() {
    let root = repo_root();
    let state_rs =
        read_source(root.join("crates/ratspeak-runtime/src/state.rs")).expect("runtime state");
    let runtime_rs =
        read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime lib");
    let interfaces_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");

    assert!(state_rs.contains("interface_reannounce_suppression"));
    assert!(state_rs.contains("suppress_next_interface_reannounce"));
    assert!(state_rs.contains("take_interface_reannounce_suppression"));
    assert!(state_rs.contains("INTERFACE_REANNOUNCE_SUPPRESSION_TTL"));

    assert!(runtime_rs.contains("take_interface_reannounce_suppression(name)"));
    assert!(runtime_rs.contains("should_reannounce_for_interface_online("));
    assert!(runtime_rs.contains("auto_announce_interval > 0"));
    assert!(runtime_rs.contains("PollActivityObservation::AnnounceSuppressed"));
    assert!(runtime_rs.contains("AnnounceSuppressionReason::InterfaceRestart"));

    assert!(interfaces_rs.contains("operation == \"update_lora\""));
    assert!(interfaces_rs.contains("matches!(&new_runtime, EditableInterfaceConfig::RNode"));
    assert!(interfaces_rs.contains("suppress_next_interface_reannounce(new_runtime.name())"));
}

#[test]
fn rnode_public_map_is_edit_only_and_privacy_gated() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    let modals_js = read_source(root.join("dashboard/static/js/modals.js")).expect("modals js");
    let interfaces_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    let rns_config_rs =
        read_source(root.join("crates/ratspeak-runtime/src/rns_config.rs")).expect("rns config");
    let manifest = read_source(root.join("src-tauri/gen/android/app/src/main/AndroidManifest.xml"))
        .expect("android manifest");
    let android_main = read_source(
        root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt"),
    )
    .expect("android main activity");
    let android_web_chrome = read_source(
        root.join(
            "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/generated/RustWebChromeClient.kt",
        ),
    )
    .expect("android generated web chrome client");
    let android_gradle = read_source(root.join("src-tauri/gen/android/app/build.gradle.kts"))
        .expect("android gradle");

    // The radio dialog is built in modals.js; the public map exists only when editing a radio.
    assert!(!index.contains(r#"id="rnode-public-map-section""#));
    let step2 = modals_js
        .split("function _rnodeStep2Html(editIface) {")
        .nth(1)
        .and_then(|tail| tail.split("\nfunction ").next())
        .expect("radio settings step");
    let advanced_idx = step2.find("'rnode-advanced'").expect("advanced settings");
    let public_map_idx = step2
        .find("(editIface ? _rnodePublicMapHtml() : '')")
        .expect("public map only when editing");
    assert!(advanced_idx < public_map_idx);
    let public_map = modals_js
        .split("function _rnodePublicMapHtml() {")
        .nth(1)
        .and_then(|tail| tail.split("\nfunction ").next())
        .expect("public map section");
    assert!(public_map.contains(r#"id="rnode-public-map-section""#));
    assert!(
        public_map.contains("_netdlgSwitch('rnode-public-map-enabled', 'Display on public map'")
    );
    assert!(public_map.contains("'rnode-public-map-latitude'"));
    assert!(public_map.contains("'rnode-public-map-longitude'"));
    assert!(public_map.contains(r#"id="rnode-public-map-use-current""#));

    let warning = "This node's approximate location data will be broadcast publicly. The location will be your current approximate location, and only change again if you update it. Location is never live tracked.";
    assert!(modals_js.contains(warning));
    assert!(modals_js.contains("title: 'Display on public map?'"));
    assert!(modals_js.contains("confirmText: 'Enable'"));
    assert!(!modals_js.contains("_rnodeSetPublicMapState"));
    assert!(modals_js.contains("Requesting current approximate location..."));
    assert!(modals_js.contains("navigator.geolocation.getCurrentPosition"));
    assert!(modals_js.contains("_rnodeResetPublicMap();"));
    assert!(modals_js.contains("_rnodeLoadPublicMap(editIface);"));
    assert!(modals_js.contains("loraArgs.public_map = publicMapSettings"));
    assert!(modals_js.contains("Math.round(value * 1000) / 1000"));

    assert!(interfaces_rs.contains("pub public_map: Option<UpdateLoraPublicMapArgs>"));
    assert!(interfaces_rs.contains("resolve_rnode_public_map_update"));
    assert!(interfaces_rs.contains("Set an identity display name before enabling public map."));
    assert!(interfaces_rs.contains("discovery_name: Some(display_name)"));

    assert!(rns_config_rs.contains("pub struct RnodePublicMapArgs"));
    assert!(rns_config_rs.contains("discoverable = yes"));
    assert!(rns_config_rs.contains("latitude = {latitude}"));
    assert!(rns_config_rs.contains("longitude = {longitude}"));
    assert!(rns_config_rs.contains("discovery_name = {discovery_name}"));
    assert!(!rns_config_rs.contains("height = {"));

    assert!(manifest.contains(r#"android.permission.ACCESS_FINE_LOCATION" />"#));
    assert!(manifest.contains(r#"android.permission.ACCESS_COARSE_LOCATION" />"#));
    assert!(!android_main.contains("RustWebChromeClient(this)"));
    assert!(!android_main.contains("RatspeakWebChromeClient"));
    assert!(android_web_chrome.contains("override fun onGeolocationPermissionsShowPrompt("));
    assert!(android_web_chrome.contains(
        "val coarseLocationPermission = arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION)"
    ));
    assert!(
        android_web_chrome
            .contains("PermissionHelper.hasPermissions(activity, coarseLocationPermission)")
    );
    assert!(android_web_chrome.contains("callback.invoke(origin, true, false)"));
    assert!(
        android_web_chrome
            .contains("onGeolocationPermissionsShowPrompt: coarse permission already granted")
    );
    assert!(
        android_gradle.contains(
            "Tauri RustWebChromeClient.kt coarse geolocation permission patch is missing"
        )
    );
}

#[test]
fn peers_sort_preference_defaults_to_last_seen_and_persists() {
    let root = repo_root();

    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    // Search and sort are one control; the options button opens the sort menu.
    assert!(index.contains(r#"id="peers-sort-btn" aria-label="Sort, sorted by last heard""#));
    assert!(index.contains(r#"aria-haspopup="menu""#));

    let peers_js = read_source(root.join("dashboard/static/js/peers.js")).expect("peers js");
    assert!(peers_js.contains("var PEERS_SORT_DEFAULT = 'last_seen';"));
    assert!(peers_js.contains(
        "var PEERS_SORT_LABELS = { name: 'Name', last_seen: 'Last heard', hops: 'Hops' };"
    ));
    assert!(peers_js.contains("RS.kit.menu(trigger, {"));
    assert!(peers_js.contains("function hydratePeersSortPreference()"));
    assert!(peers_js.contains("RS.invoke('api_app_settings')"));
    assert!(peers_js.contains("RS.invoke('set_peers_sort', { sort: peersSort })"));
    assert!(peers_js.contains("RS.listen('app_settings_updated'"));

    let interfaces_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    assert!(interfaces_rs.contains("const DEFAULT_PEERS_SORT: &str = \"last_seen\";"));
    assert!(interfaces_rs.contains("pub async fn set_peers_sort"));
    assert!(interfaces_rs.contains("\"peers_sort\": persisted_peers_sort(&state)"));
    assert!(interfaces_rs.contains("db::try_set_setting(&p, \"peers_sort\", &persisted)"));

    let tauri_lib = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri lib");
    assert!(tauri_lib.contains("set_peers_sort"));
}

#[test]
fn ratspeak_capability_marker_drives_name_badge() {
    let root = repo_root();
    let peers_cache_js =
        read_source(root.join("dashboard/static/js/peers_cache.js")).expect("peers cache");
    assert!(peers_cache_js.contains("function ratspeakDisplayNameHtml"));
    assert!(peers_cache_js.contains("return RS.kit.mark();"));
    assert!(
        !peers_cache_js.contains("&#9733;"),
        "the star is retired for the Ratspeak mark"
    );
    assert!(peers_cache_js.contains("ratspeak.client"));
    assert!(peers_cache_js.contains("supports_ratspeak"));
    assert!(peers_cache_js.contains("supportsRatspeakFeatures"));

    let ui_css =
        read_source(root.join("dashboard/static/css/07-ui-components.css")).expect("ui css");
    assert!(ui_css.contains(".ui-name-mark {"));
    let kit_js = read_source(root.join("dashboard/static/js/ui_kit.js")).expect("ui kit js");
    assert!(kit_js.contains("aria-label=\"Ratspeak user\" title=\"Ratspeak user\""));
    assert!(kit_js.contains("        ratspeak: '<g fill=\"currentColor\""));

    let identity_js =
        read_source(root.join("dashboard/static/js/identity.js")).expect("identity js");
    assert!(!identity_js.contains("ratspeak-avatar-glow"));
}

#[test]
fn frontend_shared_helpers_are_adopted() {
    let root = repo_root();
    // T2-4: one sheet shell, one peer-group builder, toast-surfaced actions.
    let constants_js =
        read_source(root.join("dashboard/static/js/constants.js")).expect("constants js");
    assert!(constants_js.contains("RS.sheetShell = {"));
    assert!(constants_js.contains("RS.invokeOrToast = function"));
    assert!(constants_js.contains("RS.buildPeerGroupItems = function"));

    let dialogs_js = read_source(root.join("dashboard/static/js/dialogs.js")).expect("dialogs js");
    assert!(
        dialogs_js.contains("var shell = RS.kit.dialog({"),
        "runtime dialogs must use the kit dialog shell"
    );
    let contact_card =
        read_source(root.join("dashboard/static/js/contact_card.js")).expect("contact card js");
    assert!(
        contact_card.contains("RS.sheetShell."),
        "contact_card.js must use the shared sheet shell"
    );
    let peers = read_source(root.join("dashboard/static/js/peers.js")).expect("peers js");
    assert!(
        peers.contains("RS.buildPeerGroupItems("),
        "peers.js must use the shared peer grouping"
    );

    // User-initiated contact/block actions surface failures, never the silent
    // `RS.invoke('add_contact'...).catch(function() {})` pattern.
    for file in [
        "dashboard/static/js/lxmf.js",
        "dashboard/static/js/peers.js",
        "dashboard/static/js/health.js",
        "dashboard/static/js/contact_card.js",
    ] {
        let source = read_source(root.join(file)).expect(file);
        for action in ["add_contact", "remove_contact", "block_contact"] {
            assert!(
                !source.contains(&format!("RS.invoke('{action}'")),
                "{file}: {action} must go through RS.invokeOrToast"
            );
        }
    }

    // The shell and Cargo builders must concatenate the same ordered modules
    // without a one-sided minification/rewrite pass.
    let build_css = read_source(root.join("dashboard/build-css.sh")).expect("build-css.sh");
    assert!(build_css.contains("MODULES=("));
    assert!(build_css.contains("for module in \"${MODULES[@]}\"; do"));
    assert!(build_css.contains("printf '\\n' >> \"$OUT\""));
    assert!(!build_css.contains("perl -0777 -pi"));
    assert!(!build_css.contains("sed -i"));

    // Every local optimistic image URL is escaped at the image render site.
    let lxmf_js = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    assert!(
        lxmf_js.contains("'<img src=\"' + escapeHtml(image.object_url || image.data_url) + '\"")
    );
}

#[test]
fn contact_list_renders_are_gated() {
    let root = repo_root();
    // T2-3: visibility gates per owning view + content-hash dedupe.
    let lxmf_js = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    assert!(lxmf_js.contains("function _gateHidden"));
    assert!(lxmf_js.contains("function _gateClean"));
    assert!(!lxmf_js.contains("function renderContactList("));
    let contacts_js =
        read_source(root.join("dashboard/static/js/contacts.js")).expect("contacts js");
    assert!(contacts_js.contains("_gateHidden('view-contacts'"));
    assert!(contacts_js.contains("if (!_gateClean(container, html)) container.innerHTML = html;"));
    // Reactions map resets on conversation switch.
    assert!(lxmf_js.contains("_msgReactions = {};"));

    assert!(
        !root.join("dashboard/static/js/connections.js").exists(),
        "the old peer table is gone"
    );

    // The live Contacts view heals gated skips on activation.
    let nav_js = read_source(root.join("dashboard/static/js/nav.js")).expect("nav js");
    assert!(nav_js.contains("contacts: function() {\n        if (typeof contactsViewActivated"));
}

#[test]
fn reaction_emoji_is_escaped_and_validated() {
    let root = repo_root();
    // Render site escapes the peer-controlled emoji text (T0-5).
    let lxmf_js = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    assert!(
        lxmf_js
            .contains("'<span aria-hidden=\"true\">' + escapeHtml(emoji) + '</span>' + (count > 1")
    );
    assert!(lxmf_js.contains(
        "'<button type=\"button\" class=\"msg-react\" data-emoji=\"' + escapeHtml(emoji)"
    ));

    // Runtime rejects markup/control characters at ingest.
    let runtime_rs = read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime");
    assert!(runtime_rs.contains("fn sanitize_reaction_emoji"));
    assert!(runtime_rs.contains("let Some(emoji) = sanitize_reaction_emoji(emoji)"));
}

#[test]
fn profile_status_frontend_contract_is_wired() {
    let root = repo_root();
    let settings_js =
        read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    assert!(settings_js.contains("var PROFILE_STATUS_MAX_BYTES = 50;"));
    assert!(settings_js.contains("function profileStatusFromPayload"));
    // Your status is set in Settings and Identity; the shell shows no status line.
    assert!(!settings_js.contains("function ensureProfileStatusElements"));
    assert!(!settings_js.contains("'header-mobile-status'"));
    assert!(settings_js.contains("Set a status"));
    assert!(settings_js.contains("profile_status"));
    assert!(settings_js.contains("function trimProfileStatusToByteLimit"));
    assert!(settings_js.contains("function openIdentityStatusEditor"));
    // The status names the identity the window shows.
    assert!(settings_js.contains(
        "RS.invoke('set_identity_status', { status: nextStatus, identityId: identityId })"
    ));
    assert!(settings_js.contains("counter.textContent = bytes + '/' + PROFILE_STATUS_MAX_BYTES;"));

    let lxmf_js = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    assert!(lxmf_js.contains("syncActiveProfileStatusFromPayload(data);"));
    assert!(!lxmf_js.contains("msg-profile-status"));

    let peers_cache_js =
        read_source(root.join("dashboard/static/js/peers_cache.js")).expect("peers cache js");
    assert!(peers_cache_js.contains("function ratspeakProfileStatusText"));
    assert!(peers_cache_js.contains("profile_status: typeof r.profile_status === 'string'"));
    assert!(peers_cache_js.contains("existing.profile_status = n.profile_status"));

    let peers_js = read_source(root.join("dashboard/static/js/peers.js")).expect("peers js");
    assert!(peers_js.contains("var status = _peerRowProfileStatus(c);"));
    assert!(
        peers_js.contains("return _peerRowProfileStatus(item.data) ? rows.status : rows.base;")
    );
    assert!(peers_js.contains("_peerListMetrics"));

    let health_js = read_source(root.join("dashboard/static/js/health.js")).expect("health js");
    assert!(health_js.contains("ratspeakProfileStatusText(p)"));

    let identity_js =
        read_source(root.join("dashboard/static/js/identity.js")).expect("identity js");
    assert!(identity_js.contains("profileStatusFromPayload(_activeIdent)"));

    let modals_css =
        read_source(root.join("dashboard/static/css/08-modals.css")).expect("modals css");
    assert!(modals_css.contains(".profile-status-input"));
    assert!(modals_css.contains(".profile-status-counter.at-limit"));

    let views_css = read_source(root.join("dashboard/static/css/10-views.css")).expect("views css");
    assert!(!views_css.contains("calc(var(--type-row-meta-size)"));
    assert!(!views_css.contains("calc(var(--text-xs)"));
}

#[test]
fn linux_package_metadata_is_explicit_for_app_stores() {
    let root = repo_root();
    let summary = "End-to-end encrypted mesh messenger";
    let homepage = "https://ratspeak.org";
    let repository = "https://github.com/ratspeak/Ratspeak";
    let long_description = "End-to-end encrypted messenger for desktop, mobile, and LoRa handhelds. If the internet goes down, messages can still travel over Wi-Fi, Bluetooth, or radio. Built on Reticulum and LXMF.";
    let metainfo_path = "resources/linux/org.ratspeak.desktop.metainfo.xml";
    let desktop_template_path = "resources/linux/Ratspeak.desktop";

    let cargo_toml = read_source(root.join("src-tauri/Cargo.toml")).expect("tauri Cargo.toml");
    assert!(cargo_toml.contains(&format!("description = \"{summary}\"")));
    assert!(cargo_toml.contains(&format!("homepage = \"{homepage}\"")));
    assert!(cargo_toml.contains(&format!("repository = \"{repository}\"")));
    assert!(
        !cargo_toml.contains("Ratspeak \u{2014}"),
        "Linux package descriptions must stay ASCII-clean for app-store display"
    );

    let tauri_config = read_source(root.join("src-tauri/tauri.conf.json")).expect("tauri config");
    let tauri_config: serde_json::Value =
        serde_json::from_str(&tauri_config).expect("valid tauri config json");
    let bundle = tauri_config
        .get("bundle")
        .and_then(|value| value.as_object())
        .expect("bundle config");
    assert_eq!(
        bundle.get("publisher").and_then(|value| value.as_str()),
        Some("Ratspeak LLC")
    );
    assert_eq!(
        bundle.get("homepage").and_then(|value| value.as_str()),
        Some(homepage)
    );
    assert_eq!(
        bundle
            .get("shortDescription")
            .and_then(|value| value.as_str()),
        Some(summary)
    );
    assert_eq!(
        bundle
            .get("longDescription")
            .and_then(|value| value.as_str()),
        Some(long_description)
    );
    assert_eq!(
        bundle.get("category").and_then(|value| value.as_str()),
        Some("SocialNetworking")
    );

    let icons = bundle
        .get("icon")
        .and_then(|value| value.as_array())
        .expect("bundle icons");
    for expected in [
        "icons/32x32.png",
        "icons/64x64.png",
        "icons/128x128.png",
        "icons/icon.png",
    ] {
        assert!(
            icons.iter().any(|value| value.as_str() == Some(expected)),
            "Linux bundles must include {expected} for hicolor/app-store icon lookup"
        );
    }

    let linux = bundle
        .get("linux")
        .and_then(|value| value.as_object())
        .expect("linux bundle config");
    for target in ["deb", "rpm"] {
        let config = linux
            .get(target)
            .and_then(|value| value.as_object())
            .expect("linux package target config");
        assert_eq!(
            config
                .get("desktopTemplate")
                .and_then(|value| value.as_str()),
            Some(desktop_template_path)
        );
        let files = config
            .get("files")
            .and_then(|value| value.as_object())
            .expect("linux package custom files");
        assert_eq!(
            files
                .get("/usr/share/metainfo/org.ratspeak.desktop.metainfo.xml")
                .and_then(|value| value.as_str()),
            Some(metainfo_path)
        );
        // The CLI declares WebKitGTK, GTK, and the tray library; every other linked one is ours.
        let (required, cli_injected): (&[&str], &str) = if target == "deb" {
            (
                &["libpcsclite1", "libasound2t64 | libasound2", "libudev1"],
                "libayatana-appindicator3-1",
            )
        } else {
            (
                &[
                    "libpcsclite.so.1()(64bit)",
                    "libasound.so.2()(64bit)",
                    "libudev.so.1()(64bit)",
                ],
                "libayatana-appindicator3.so.1()(64bit)",
            )
        };
        let depends = config
            .get("depends")
            .and_then(|value| value.as_array())
            .expect("linux package dependencies");
        for library in required {
            assert!(
                depends.iter().any(|value| value.as_str() == Some(library)),
                "{target} must require {library}"
            );
        }
        assert!(
            !depends
                .iter()
                .any(|value| value.as_str() == Some(cli_injected)),
            "{target} must leave {cli_injected} to the Tauri CLI so it is declared once"
        );
    }
    assert_eq!(
        linux["appimage"]["bundleMediaFramework"],
        serde_json::Value::Bool(true),
        "AppImage must bundle GStreamer for WebKit media"
    );
    let appimage_files = linux
        .get("appimage")
        .and_then(|value| value.get("files"))
        .and_then(|value| value.as_object())
        .expect("appimage custom files");
    assert_eq!(
        appimage_files
            .get("/usr/share/metainfo/org.ratspeak.desktop.metainfo.xml")
            .and_then(|value| value.as_str()),
        Some(metainfo_path)
    );
    for soname in [
        "libayatana-appindicator3.so.1",
        "libayatana-ido3-0.4.so.0",
        "libayatana-indicator3.so.7",
        "libdbusmenu-glib.so.4",
        "libdbusmenu-gtk3.so.4",
    ] {
        let destination = format!("/usr/lib/{soname}");
        let source = format!("resources/linux/appimage-runtime/{soname}");
        assert_eq!(
            appimage_files
                .get(&destination)
                .and_then(|value| value.as_str()),
            Some(source.as_str()),
            "AppImage must explicitly bundle {soname}"
        );
    }

    let stage_runtime = read_source(root.join("scripts/release/stage-appimage-runtime.sh"))
        .expect("AppImage runtime staging gate");
    let verify_runtime = read_source(root.join("scripts/release/verify-appimage-runtime.sh"))
        .expect("AppImage runtime verification gate");
    for soname in [
        "libayatana-appindicator3.so.1",
        "libayatana-ido3-0.4.so.0",
        "libayatana-indicator3.so.7",
        "libdbusmenu-glib.so.4",
        "libdbusmenu-gtk3.so.4",
    ] {
        assert!(stage_runtime.contains(soname));
        assert!(verify_runtime.contains(soname));
    }
    for check in [
        "--appimage-offset",
        "umask 0000",
        "unsquashfs -no-progress -no-xattrs",
        "LD_LIBRARY_PATH=\"$runtime_dir\" ldd",
        "-name 'libwayland-client.so*'",
        "line ~ /GDK_BACKEND/",
        "for launcher in AppRun AppRun.wrapped",
        "-prune -perm 0755",
        "-type f ! -perm -0444",
        "-type f -perm -0100 ! -perm -0001",
        "-type d ! -perm -0555",
        "gst_dir=\"$runtime_dir/gstreamer-1.0\"",
        "appimage-gstreamer-plugins.txt",
        "AppImage bundles unlisted GStreamer plugins",
        "gst-plugin-scanner",
        "GST_PLUGIN_SYSTEM_PATH_1_0",
    ] {
        assert!(
            verify_runtime.contains(check),
            "AppImage verifier is missing {check}"
        );
    }
    assert!(stage_runtime.contains("appimage-gstreamer-plugins.txt"));
    assert!(stage_runtime.contains("GSTREAMER_PLUGINS_DIR="));
    let gst_plugins = read_source(root.join("scripts/release/appimage-gstreamer-plugins.txt"))
        .expect("AppImage GStreamer plugin list");
    let gst_plugins: Vec<&str> = gst_plugins
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .collect();
    // Elements WebKitGTK instantiated for voice memos and ringtones in the Linux lab.
    for plugin in [
        "coreelements",
        "app",
        "playback",
        "typefindfunctions",
        "gio",
        "wavparse",
        "audiofx",
        "audioconvert",
        "audioresample",
        "volume",
        "interleave",
        "autodetect",
        "pulseaudio",
    ] {
        assert!(
            gst_plugins.contains(&plugin),
            "AppImage must bundle GStreamer plugin {plugin}"
        );
    }
    let verify_packages = read_source(root.join("scripts/release/verify-linux-package-deps.sh"))
        .expect("Linux package dependency gate");
    for requirement in [
        "libayatana-appindicator3-1",
        "libayatana-appindicator3.so.1()(64bit)",
        "(NEEDED)",
        "has no Debian package mapping",
        "sort | uniq -d",
        "declares duplicate dependencies",
    ] {
        assert!(verify_packages.contains(requirement));
    }

    // A desktop without a tray must not crash startup or strand a hidden window.
    let shell = read_source(root.join("src-tauri/src/lib.rs")).expect("desktop shell");
    assert!(shell.contains("} else if let Err(error) = install_desktop_tray(app.handle()) {"));
    assert!(shell.contains("&& close_hides_main_window(app_handle)"));
    assert!(!shell.contains("install_desktop_tray(app)?;"));

    let desktop =
        read_source(root.join("src-tauri/resources/linux/Ratspeak.desktop")).expect("desktop");
    assert!(desktop.contains("Name={{name}}"));
    assert!(desktop.contains("Comment={{comment}}"));
    assert!(desktop.contains("Icon={{icon}}"));
    assert!(desktop.contains("Categories={{categories}}Chat;InstantMessaging;"));
    assert!(desktop.contains("StartupNotify=true"));

    let metainfo = read_source(root.join("src-tauri").join(metainfo_path)).expect("metainfo");
    assert!(metainfo.contains("<name>Ratspeak</name>"));
    assert!(metainfo.contains("<summary>End-to-end encrypted mesh messenger</summary>"));
    assert!(metainfo.contains("<developer_name>Ratspeak LLC</developer_name>"));
    assert!(metainfo.contains("<url type=\"homepage\">https://ratspeak.org</url>"));
    assert!(
        metainfo.contains("<url type=\"vcs-browser\">https://github.com/ratspeak/Ratspeak</url>")
    );
    assert!(metainfo.contains("<content_rating type=\"oars-1.1\">"));
    assert!(metainfo.contains("<launchable type=\"desktop-id\">Ratspeak.desktop</launchable>"));
    assert!(metainfo.contains("<icon type=\"stock\">ratspeak</icon>"));
}

#[test]
fn ratspeak_commands_use_current_rns_handle_not_process_singleton() {
    let root = repo_root();
    for rel in [
        "crates/ratspeak-tauri/src/commands/interfaces.rs",
        "crates/ratspeak-tauri/src/commands/ble.rs",
    ] {
        let path = root.join(rel);
        let source = read_source(&path).expect("source file");
        assert!(
            !source.contains("get_instance()"),
            "{} must use AppState.rns so soft restarts do not keep stale handles",
            rel
        );
    }
}

#[test]
fn android_service_is_not_sticky_without_runtime_ownership() {
    let root = repo_root();
    let service =
        read_source(root.join(
            "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakService.kt",
        ))
        .expect("service source");

    assert!(service.contains("return START_NOT_STICKY"));
    assert!(!service.contains("return START_STICKY"));
    let create = service
        .split("override fun onCreate()")
        .nth(1)
        .unwrap()
        .split("override fun onStartCommand")
        .next()
        .unwrap();
    let admission = create
        .find(
            "if (!RatspeakNativeBridge.hasActivitySession() || RatspeakNativeBridge.coreStartupFailed)",
        )
        .unwrap();
    let rejected = create[admission..]
        .split("sessionAdmitted = true")
        .next()
        .unwrap();
    let promote = rejected
        .find("startForegroundTyped(microphoneCapture = false)")
        .unwrap();
    assert!(rejected.find("createNotificationChannel()").unwrap() < promote);
    assert!(
        promote
            < rejected
                .find("stopForeground(STOP_FOREGROUND_REMOVE)")
                .unwrap()
    );
    assert!(
        rejected
            .find("stopForeground(STOP_FOREGROUND_REMOVE)")
            .unwrap()
            < rejected.rfind("stopSelf()").unwrap()
    );
    assert!(!rejected.contains("publishReady(this)"));
    assert!(!rejected.contains("RatspeakPlatformSupervisor.start(this)"));
    assert!(service.contains("!sessionAdmitted -> \"Open Ratspeak to resume\""));
    assert!(admission < create.find("startForegroundTyped(").unwrap());
    assert!(admission < create.find("publishReady(this)").unwrap());
    assert!(
        admission
            < create
                .find("RatspeakPlatformSupervisor.start(this)")
                .unwrap()
    );
    let start = service
        .split("override fun onStartCommand")
        .nth(1)
        .unwrap()
        .split("override fun onDestroy")
        .next()
        .unwrap();
    assert!(
        start.find("if (!sessionAdmitted)").unwrap() < start.find("when (intent?.action)").unwrap()
    );
    let activity = read_source(
        root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt"),
    )
    .unwrap();
    assert!(
        activity
            .find("RatspeakNativeBridge.beginActivitySession()")
            .unwrap()
            < activity.find("super.onCreate(savedInstanceState)").unwrap()
    );
    let bridge = read_source(root.join(
        "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakNativeBridge.kt",
    ))
    .unwrap();
    assert!(bridge.contains("fun hasActivitySession(): Boolean"));
    assert!(
        !bridge.contains("putBoolean(\"activitySession"),
        "bootstrap authority must never survive process death"
    );
}

#[test]
fn android_ime_pipeline_resizes_the_webview_once_per_keyboard_change() {
    let root = repo_root();
    let manifest = read_source(root.join("src-tauri/gen/android/app/src/main/AndroidManifest.xml"))
        .expect("Android manifest");
    let activity = read_source(
        root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt"),
    )
    .expect("Android MainActivity");
    let nav = read_source(root.join("dashboard/static/js/nav.js")).expect("navigation source");

    assert!(manifest.contains(r#"android:windowSoftInputMode="adjustResize""#));
    assert!(activity.contains("WindowInsetsCompat.Type.ime()"));
    // Padding owns IME geometry; an IME inset reaching WebView M139+ shrinks it twice.
    assert!(activity.contains("view.setPadding(bars.left, 0, bars.right, ime.bottom)"));
    assert!(activity.contains(
        "WindowInsetsCompat.Builder(insets)\n                .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)"
    ));
    assert!(!activity.contains("WindowInsetsCompat.CONSUMED"));
    assert!(activity.contains("pendingBottom = if (imeVisible) 0 else"));
    assert!(!activity.contains("appOwnsVisibleIme"));
    assert!(!activity.contains("inputMethod.isActive(webView)"));
    assert!(!activity.contains("WindowInsetsAnimationCompat.Callback"));
    assert!(!activity.contains("window.ratspeakApplyNativeImeGeometry"));
    assert!(!nav.contains("function _androidImeViewportMetrics"));
    assert!(!nav.contains("window.ratspeakApplyNativeImeGeometry"));
    assert!(nav.contains("_setRootStyleProperty('--app-height', currentHeight + 'px')"));
    assert!(nav.contains("function _keyboardOpenAfterResize("));
}

#[test]
fn android_native_release_lint_is_strict_and_api_guarded() {
    let root = repo_root();
    let gradle = read_source(root.join("src-tauri/gen/android/app/build.gradle.kts"))
        .expect("Android app Gradle source");
    let manifest = read_source(root.join("src-tauri/gen/android/app/src/main/AndroidManifest.xml"))
        .expect("Android manifest");
    let main_activity = read_source(
        root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt"),
    )
    .expect("Android MainActivity");
    let platform_supervisor = read_source(root.join(
        "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakPlatformSupervisor.kt",
    ))
    .expect("Android platform supervisor");
    let service =
        read_source(root.join(
            "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakService.kt",
        ))
        .expect("Android service");
    let gatt =
        read_source(root.join(
            "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakBleGatt.kt",
        ))
        .expect("Android BLE GATT bridge");
    let release = read_source(root.join(".github/workflows/release-android.yml"))
        .expect("Android release workflow");

    assert!(gradle.contains("warningsAsErrors = true"));
    assert!(gradle.contains("abortOnError = true"));
    assert!(!gradle.contains("baseline ="));
    for deliberate_exclusion in [
        "AndroidGradlePluginVersion",
        "GradleDependency",
        "IconDuplicates",
    ] {
        assert!(gradle.contains(deliberate_exclusion));
    }
    for unsafe_exclusion in ["MissingPermission", "NewApi", "WakelockTimeout"] {
        assert!(!gradle.contains(unsafe_exclusion));
    }
    assert!(release.contains("./gradlew :app:lintArm64Release --warning-mode all"));

    assert!(manifest.contains(r#"android.hardware.touchscreen"#));
    assert!(manifest.contains(r#"android.hardware.wifi"#));
    assert!(manifest.contains(r#"android:banner="@mipmap/ic_launcher""#));
    assert!(manifest.contains(r#"android:roundIcon="@mipmap/ic_launcher_round""#));
    assert!(main_activity.contains("ContextCompat.startForegroundService(this, serviceIntent)"));
    assert!(platform_supervisor.contains("ContextCompat.registerReceiver("));
    assert!(platform_supervisor.contains("ContextCompat.RECEIVER_NOT_EXPORTED"));
    assert!(main_activity.contains("Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q"));
    assert_eq!(
        service
            .matches("if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return")
            .count(),
        3
    );
    assert!(gatt.contains("Manifest.permission.BLUETOOTH_CONNECT"));
    assert!(gatt.contains("ContextCompat.checkSelfPermission("));
    assert!(gatt.contains("catch (_: SecurityException)"));
}

#[test]
fn game_event_init_does_not_depend_on_missing_network_watcher() {
    let source =
        read_source(repo_root().join("dashboard/static/js/games_tab.js")).expect("js source");

    assert!(source.contains("typeof _startNetworkUnstableWatcher === 'function'"));
    assert!(!source.contains("_gameEventsReady = true;\n        _startNetworkUnstableWatcher();"));
}

#[test]
fn notifications_use_canonical_names_and_ignore_watched_game_unread() {
    let root = repo_root();

    let games_js = read_source(root.join("dashboard/static/js/games_tab.js")).expect("games js");
    assert!(games_js.contains("function _isViewingSession(sessionId)"));
    assert!(games_js.contains("function _markSessionReadLocal(sessionId, options)"));
    assert!(games_js.contains("_markViewedSessionRead({ render: false });"));
    assert!(
        games_js
            .contains("_markSessionReadLocal(data.session_id, { render: false, force: true });")
    );
    assert!(games_js.contains(
        "if (_allSessions[i].unread > 0 && !_isViewingSession(_allSessions[i].game_id)) total++;"
    ));

    let games_rs =
        read_source(root.join("crates/ratspeak-tauri/src/commands/games.rs")).expect("games rs");
    assert!(games_rs.contains("emit_game_sessions(&state_arc, &identity_id, None).await;"));

    let lxmf_js = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    assert!(lxmf_js.contains("function _messageSourceName(msg)"));
    assert!(lxmf_js.contains("msg.source_display_name"));
    assert!(lxmf_js.contains("var fromLabel = _messageSourceName(msg);"));
    assert!(lxmf_js.contains("var notifFrom = _messageSourceName(msg);"));

    let runtime_rs =
        read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime lib");
    assert!(runtime_rs.contains("\"source_display_name\": source_display_name"));
    assert!(runtime_rs.contains("db::get_peers_by_hashes(pool, &hashes, identity_id)"));
    assert!(
        !runtime_rs.contains("downloaded from relay"),
        "background Offline Inbox downloads must rely on per-message notifications"
    );
}

#[test]
fn notification_attention_uses_visibility_not_transport_settlement_or_selected_state() {
    let root = repo_root();
    let state =
        read_source(root.join("crates/ratspeak-runtime/src/state.rs")).expect("runtime state");
    let runtime =
        read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime lib");
    let voice =
        read_source(root.join("crates/ratspeak-runtime/src/voice.rs")).expect("voice runtime");
    let channels = read_source(root.join("crates/ratspeak-runtime/src/channels.rs"))
        .expect("channels runtime");
    let system = read_source(root.join("crates/ratspeak-tauri/src/commands/system.rs"))
        .expect("system commands");
    let mobile = read_source(root.join("src-tauri/src/mobile_native.rs")).expect("mobile shell");
    let shell = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri shell");
    let state_js = read_source(root.join("dashboard/static/js/state.js")).expect("state js");
    let lxmf_js = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    let games_js = read_source(root.join("dashboard/static/js/games_tab.js")).expect("games js");

    assert!(state.contains("notification_foreground: AtomicBool"));
    assert!(state.contains("pub fn should_surface_native_notification(&self) -> bool"));
    assert!(state.contains("if self.should_surface_native_notification()"));
    assert!(
        runtime
            .matches("!state.should_surface_native_notification()")
            .count()
            >= 2
    );
    assert!(voice.contains("!state.should_surface_native_notification()"));
    assert!(channels.contains("!state.should_surface_native_notification()"));
    // Desktop focus is attention only; the network lifecycle follows visibility.
    assert!(system.contains("state.set_notification_foreground(attention);"));
    assert!(!system.contains("state.set_notification_foreground(fg);"));
    assert!(state_js.contains("args: { foreground: !document.hidden, attention: foreground },"));
    assert!(mobile.contains("state.set_notification_foreground(foreground);"));
    assert!(shell.contains("state.set_notification_foreground(foreground);"));

    assert!(state_js.contains("window.RS.isAttentionForeground = function()"));
    assert!(lxmf_js.contains(
        "var conversationVisible = _isConversationActivelyVisible(msg.source, msg.thread)"
    ));
    assert!(lxmf_js.contains("if (appForeground && !conversationVisible)"));
    assert!(lxmf_js.contains("!window.__TAURI_INTERNALS__ && !appForeground"));
    assert!(games_js.contains("!RS.isAttentionForeground()"));
    assert!(games_js.contains("if (appForeground)"));
    assert!(games_js.contains("!window.__TAURI_INTERNALS__ && !appForeground"));
}

#[test]
fn games_new_game_uses_the_kit_large_dialog() {
    let root = repo_root();
    let games_js = read_source(root.join("dashboard/static/js/games_tab.js")).expect("games js");
    assert!(games_js.contains("size: 'lg',\n            className: 'ng-dialog',"));
    assert!(games_js.contains("className: 'game-result-dialog',"));
    assert!(!games_js.contains("function _presentModal"));
    assert!(games_js.contains("window.openNewGame = openNewGame;"));
    assert!(!games_js.contains("RS.sheetShell."));

    let games_css = read_source(root.join("dashboard/static/css/11-games.css")).expect("games css");
    let responsive_css =
        read_source(root.join("dashboard/static/css/13-responsive.css")).expect("css");
    for css in [&games_css, &responsive_css] {
        assert!(!css.contains("games-new-dialog"));
        assert!(!css.contains(".games-sheet-"));
    }
}

#[test]
fn games_ui_uses_runtime_manifests_and_accessible_atomic_actions() {
    let root = repo_root();
    let games_js = read_source(root.join("dashboard/static/js/games_tab.js")).expect("games js");
    let game_registry =
        read_source(root.join("dashboard/static/js/game_registry.js")).expect("game registry js");
    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    let games_css = read_source(root.join("dashboard/static/css/11-games.css")).expect("games css");

    assert!(games_js.contains("RS.invoke('get_available_games')"));
    assert!(games_js.contains("var _manifestsById = {};"));
    assert!(games_js.contains("RS.games.views.register('ttt'"));
    assert!(games_js.contains("RS.games.views.register('chess'"));
    assert!(games_js.contains("var context = _gameViewContext(session, panel);"));
    assert!(games_js.contains("gameView.renderBoard(session, context)"));
    assert!(games_js.contains("gameView.bindBoard(session, _gameViewContext(session, panel))"));
    assert!(games_js.contains("RS.games.views.supportedManifests("));
    assert!(games_js.contains("app_id: 'four_in_a_row', display_name: 'Four in a Row'"));
    assert!(games_js.contains("gameView.playerMeta(session, context)"));
    assert!(games_js.contains("view.renderActiveControls(session)"));
    assert!(games_js.contains("view.bindControls(session, {"));
    assert!(!games_js.contains("if (appId === 'ttt') {\n            html += _renderTTTBoard"));
    assert!(game_registry.contains("function register(appId, adapter)"));
    assert!(game_registry.contains("function get(appId)"));
    assert!(game_registry.contains("function listIds()"));
    assert!(game_registry.contains("function supportedManifests(manifests)"));
    let registry_script = index.find("/static/js/game_registry.js").unwrap();
    let four_script = index.find("/static/js/four_in_a_row_view.js").unwrap();
    let games_script = index.find("/static/js/games_tab.js").unwrap();
    assert!(registry_script < four_script && four_script < games_script);
    assert!(games_js.contains("function _beginSessionAction(sessionId)"));
    assert!(games_js.contains("function _drawOfferOwner(session)"));
    assert!(games_js.contains("function _canDeleteSession(session)"));
    assert!(games_js.contains("function _handleGameActionFailure(data)"));
    assert!(games_js.contains("function _activeMoveDeliveryText(state)"));
    assert!(games_js.contains("escapeHtml(_gameName(appId) + ' \u{b7} ' + _statusText(s))"));
    assert!(games_js.contains("_timeHtml(_sessionTime(s))"));
    assert!(games_js.contains("finishPromotion(null);"));
    assert!(games_js.contains("_isMe(session, _drawOfferOwner(session))"));
    assert!(games_js.contains("if (!_beginSessionAction(session.game_id)) return;"));
    assert!(games_js.contains("if (!_beginSessionAction(sid)) return;"));
    assert!(games_js.contains("RS.listen('game_protocol_error'"));
    assert!(games_js.contains("role=\"gridcell\""));
    assert!(games_js.contains("aria-label=\"Tic-Tac-Toe board\""));
    assert!(games_js.contains("function _chessPieceName(piece)"));
    assert!(games_css.contains(".ttt-cell:focus-visible"));
    assert!(games_css.contains(".chess-square:focus-visible"));
    assert!(games_css.contains(".four-lane-action:focus-visible"));
    assert!(!games_css.contains("var(--surface-overlay)"));
    assert!(
        !games_css.contains(".game-modal") && !games_css.contains("-overlay {"),
        "Games use the kit dialog and result card instead of parallel legacy overlays"
    );
}

#[test]
fn four_in_a_row_view_is_accessible_theme_native_and_protocol_thin() {
    let root = repo_root();
    let games_js = read_source(root.join("dashboard/static/js/games_tab.js")).expect("games js");
    let registry =
        read_source(root.join("dashboard/static/js/game_registry.js")).expect("registry js");
    let four = read_source(root.join("dashboard/static/js/four_in_a_row_view.js"))
        .expect("four in a row view js");
    let css = read_source(root.join("dashboard/static/css/11-games.css")).expect("games css");

    assert!(four.contains("var APP_ID = 'four_in_a_row';"));
    assert!(four.contains("RS.games.views.register(APP_ID"));
    assert!(four.contains("var CELL_COUNT = ROWS * COLUMNS;"));
    assert!(four.contains("role=\"grid\" aria-label=\"Four in a Row board\""));
    assert!(four.contains("role=\"gridcell\""));
    assert!(four.contains("aria-rowindex=\""));
    assert!(four.contains("aria-colindex=\""));
    assert!(four.contains("class=\"four-lane-action\""));
    assert!(four.contains("role=\"group\" aria-label=\"Column drop controls\""));
    assert!(four.contains("context.sendMove({ c: column }"));
    assert!(!four.contains("payload: { board:"));
    assert!(!four.contains("payload: { turn:"));
    assert!(four.contains("fields: ['board', 'last_column', 'last_row', 'last_cell']"));
    assert!(four.contains("event.key === 'ArrowLeft'"));
    assert!(four.contains("event.key === 'ArrowRight'"));
    assert!(four.contains("event.key === 'Home'"));
    assert!(four.contains("event.key === 'End'"));
    assert!(games_js.contains("function _sendGameViewMove(session, payload, optimistic)"));
    assert!(games_js.contains("function _sessionValue(session, key, fallback)"));
    assert!(games_js.contains("_sessionValue(session, 'move_count', 0)"));
    assert!(games_js.contains("_sessionValue(record, 'move_count', null)"));
    assert!(games_js.contains("_sessionValue(session, 'winner', '')"));
    assert!(games_js.contains("RS.games.optimistic.restoreFields(session, backup.adapter_fields)"));
    assert!(registry.contains("function sessionValue(session, key, fallback)"));
    assert!(registry.contains("RS.games.state = Object.freeze"));
    assert!(registry.contains("function captureFields(target, fields)"));
    assert!(registry.contains("function restoreFields(target, snapshot)"));
    assert!(css.contains(".four-token-a"));
    assert!(css.contains(".four-token-b"));
    assert!(css.contains(".four-win-trace line"));
    assert!(css.contains(".four-win-trace.animate line"));
    assert!(css.contains("@keyframes fourSettle"));
    assert!(css.contains("@media (prefers-reduced-motion: reduce)"));
}

#[test]
fn games_transport_uses_native_lxmf_fields_and_a_durable_outbox() {
    let root = repo_root();
    let lxmf = read_source(root.join("crates/ratspeak-runtime/src/lxmf.rs")).expect("lxmf rs");
    let games = read_source(root.join("crates/ratspeak-tauri/src/commands/games.rs"))
        .expect("games commands");
    let db = read_source(root.join("crates/ratspeak-db/src/db.rs")).expect("db source");
    let runtime =
        read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime source");
    let state =
        read_source(root.join("crates/ratspeak-runtime/src/state.rs")).expect("state source");

    assert!(lxmf.contains("use lxmf_core::message_api::{"));
    assert!(!lxmf.contains("use lxmf_core::message::LxMessage"));
    assert!(lxmf.contains("apply_lrgp_fields_to_message"));
    assert!(lxmf.contains(".set_msgpack_field(field_id, bytes)"));
    assert!(games.contains("db::persist_outbound_game_action("));
    assert!(games.contains("db::rollback_outbound_game_action("));
    assert!(games.contains("reason = \"resend_required\";"));
    assert!(games.contains("lrgp::protocol::pack_lxmf_fields"));
    assert!(runtime.contains("inbound_admission::decode_game(msg, sender_authenticated)"));
    let admission_game =
        read_source(root.join("crates/ratspeak-runtime/src/inbound_admission/game.rs"))
            .expect("shared LRGP admission");
    assert!(admission_game.contains("protocol::unpack_envelope(&fields)"));
    assert!(admission_game.contains("meta.unique_map()"));
    assert!(admission_game.contains("if !authenticated"));
    assert!(db.contains("lrgp::protocol::validate_envelope"));
    assert!(db.contains("pub fn persist_outbound_game_action("));
    assert!(db.contains("pub fn rollback_outbound_game_action("));
    assert!(!db.contains("INSERT OR REPLACE INTO app_actions"));
    assert!(runtime.contains("fn lrgp_sender_authenticated("));
    assert!(runtime.contains(".rollback_incoming("));
    assert!(runtime.contains(".forget_incoming_nonce("));
    assert!(runtime.contains("fn game_delivery_state_is_in_flight(state: &str)"));
    assert!(runtime.contains("sweep_stale_game_deliveries(&tick_state).await"));
    let proof_completion =
        rust_function_block(&runtime, "complete_authenticated_lxmf_delivery_proof");
    assert!(proof_completion.contains(".lrgp_msg_to_session"));
    assert!(proof_completion.contains("update_game_session_delivery_state("));
    assert!(state.contains("LrgpRouter::with_builtin_apps()"));
    assert!(!state.contains("register(Box::new(lrgp::apps::tictactoe"));
    for field in ["validation", "preferred_delivery", "ttl"] {
        assert!(games.contains(&format!("\"{field}\": manifest.{field}")));
    }
}

#[test]
fn games_view_uses_the_kit_surfaces() {
    let index = read_source(repo_root().join("dashboard/index.html")).expect("dashboard index");
    let games_css =
        read_source(repo_root().join("dashboard/static/css/11-games.css")).expect("games css");

    assert!(index.contains("<div class=\"ui-split games-layout\">"));
    assert!(index.contains("<section class=\"ui-pane games-pane\""));
    assert!(index.contains("<section class=\"ui-detail games-detail\" id=\"games-detail\""));
    for selector in [".games-layout {", ".games-pane {", ".games-detail {"] {
        let rule = games_css
            .split(selector)
            .nth(1)
            .map(|rest| rest.split('}').next().unwrap_or(""))
            .unwrap_or("");
        assert!(
            !rule.contains("background"),
            "{selector} must take the kit pane and detail surfaces"
        );
    }
}

#[test]
fn process_diagnostics_are_explicit_opt_in() {
    let source = read_source(repo_root().join("src-tauri/src/lib.rs")).expect("app shell");
    let policy = read_source(repo_root().join("crates/ratspeak-tauri/src/diagnostics.rs"))
        .expect("diagnostics target policy");
    let core =
        read_source(repo_root().join("crates/ratspeak-tauri/src/lib.rs")).expect("tauri core");
    let ble = read_source(repo_root().join("crates/ratspeak-tauri/src/commands/ble.rs"))
        .expect("BLE commands");
    let events = read_source(repo_root().join("dashboard/static/js/tauri_events.js"))
        .expect("frontend event listeners");

    assert!(source.contains("fn diagnostics_enabled()"));
    assert!(source.contains("env_flag(\"RATSPEAK_DIAGNOSTICS\")"));
    assert!(source.contains("fn process_diagnostics_enabled()"));
    assert!(source.contains("fn process_diagnostics_enabled_for_build("));
    assert!(source.contains("cfg!(all(target_os = \"ios\", debug_assertions))"));
    assert!(source.contains("explicit_opt_in || ios_debug_build"));
    assert!(source.contains("if !process_diagnostics_enabled()"));
    assert!(source.contains("fn diagnostic_file_enabled()"));
    assert!(source.contains("RATSPEAK_DIAGNOSTIC_FILE"));
    assert!(!source.contains("const DEFAULT_FILTER"));
    assert!(source.contains("fn diagnostic_metadata_allowed("));
    assert_eq!(
        source
            .matches(".with(filter_fn(diagnostic_metadata_allowed))")
            .count(),
        6,
        "every platform subscriber path must intersect EnvFilter with the immutable target policy"
    );
    assert!(policy.contains("pub fn target_allowed(target: &str) -> bool"));
    assert!(policy.contains("pub fn metadata_allowed(metadata: &tracing::Metadata<'_>) -> bool"));
    assert!(policy.contains("PROHIBITED_FIELD_NAMES"));
    assert!(policy.contains(
        "const SAFE_BLE_LIFECYCLE_TARGET: &str = \"rns_interface::ble_rnode::lifecycle\""
    ));
    assert!(policy.contains("const SAFE_BLE_LIFECYCLE_FIELDS: &[&str]"));
    assert!(policy.contains("fn safe_ble_lifecycle_metadata("));
    for denied in ["rns_interface", "lxmf_core::router", "ble_diag"] {
        assert!(policy.contains(denied));
    }
    assert!(core.contains("spawn_ble_event_broadcaster(&app_state)"));
    assert!(!core.contains("spawn_ble_diag_broadcaster"));
    assert!(!ble.contains("subscribe_ble_diag"));
    assert!(!events.contains("RS.listen('ble_diag'"));
}

#[test]
fn rsreticulum_ble_lifecycle_diagnostics_use_one_closed_privacy_safe_callsite() {
    let root = repo_root();
    let policy = read_source(root.join("crates/ratspeak-tauri/src/diagnostics.rs"))
        .expect("diagnostics target policy");
    let ble = read_source(root.join("../rsReticulum/crates/rns-interface/src/ble_rnode.rs"))
        .expect("rsReticulum BLE RNode source");
    let helper = rust_function_block(&ble, "trace_ble_lifecycle");

    assert!(policy.contains("rns_interface::ble_rnode::lifecycle"));
    assert_eq!(
        ble.matches("target: BLE_LIFECYCLE_TRACE_TARGET").count(),
        1,
        "the reviewed target must have one structured emission callsite"
    );
    assert!(helper.contains("stage: &'static str"));
    assert!(helper.contains("result_class: &'static str"));
    assert!(helper.contains("tx_read: Option<bool>"));
    assert!(helper.contains("tx_notify: Option<bool>"));
    assert!(helper.contains("\"BLE RNode generation lifecycle\""));
    assert!(helper.contains("tracing::info!("));
    for prohibited in [
        "address",
        "device",
        "error",
        "name",
        "packet",
        "passkey",
        "payload",
        "peripheral",
        "pin",
        "uri",
        "uuid",
        "value",
    ] {
        assert!(
            !helper.contains(prohibited),
            "privacy-safe BLE lifecycle helper must not accept {prohibited}"
        );
    }
}

#[test]
fn semantic_ble_and_auto_activity_adapters_preserve_the_privacy_boundary() {
    let root = repo_root();
    let ble =
        read_source(root.join("crates/ratspeak-tauri/src/commands/ble.rs")).expect("BLE commands");
    let interfaces = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interface commands");
    let adapter =
        read_source(root.join("crates/ratspeak-tauri/src/commands/interface_activity.rs"))
            .expect("interface Activity adapter");
    let state =
        read_source(root.join("crates/ratspeak-runtime/src/state.rs")).expect("runtime state");
    let events = read_source(root.join("dashboard/static/js/tauri_events.js"))
        .expect("frontend event listeners");
    let shell = read_source(root.join("src-tauri/src/lib.rs")).expect("command registration");
    let mobile_native =
        read_source(root.join("src-tauri/src/mobile_native.rs")).expect("mobile native bridge");

    assert!(adapter.contains("record_event_fenced("));
    assert!(adapter.contains("is_current_activity_origin_fence(fence)"));
    assert!(!adapter.contains("reason: String"));
    assert!(!adapter.contains("address"));
    assert!(!adapter.contains("device"));
    assert!(!adapter.contains("ifname"));

    assert!(ble.contains("ble_peer_activity_transition("));
    assert!(ble.contains("ble_rnode_activity_transition("));
    assert!(ble.contains("InterfaceDegradationReason::PeripheralUnavailable"));
    assert!(ble.contains("let mut peripheral_degradation_recorded = false;"));
    assert!(ble.contains("activity_fence: ActivityRequestFence"));
    assert!(!ble.contains("subscribe_ble_diag"));
    assert!(!ble.contains(".record_event("));

    let auto_relay = interfaces
        .split("pub fn spawn_auto_event_broadcaster")
        .nth(1)
        .and_then(|tail| {
            tail.split("pub async fn api_list_network_interfaces")
                .next()
        })
        .expect("AutoInterface product relay");
    assert!(auto_relay.contains("AutoInterfaceEvent::JoinFailed"));
    assert!(auto_relay.contains("AutoInterfaceEvent::CarrierState"));
    assert!(auto_relay.contains("emit_to_all("));
    assert!(!auto_relay.contains("record_interface_activity"));
    assert!(!auto_relay.contains("activity.record"));

    assert!(state.contains("rns_crypto::random::random_16()"));
    assert!(state.contains("claim_ble_rnode_activity_operation"));
    assert!(state.contains("take_pending_ble_rnode_activity_operation"));
    assert!(state.contains("take_initializing_ble_rnode_activity_operation"));
    assert!(state.contains("BleRnodeActivityOperationPhase::Initializing"));
    assert!(state.contains("BleRnodeActivityOperationPhase::Completing"));
    assert!(state.contains("rollback_context: Option<BleRnodeRollbackContext>"));
    assert!(state.contains("pending.take().map(|operation| {"));
    assert!(state.contains("*pending = None;"));
    assert!(shell.contains("mod mobile_native"));
    assert!(mobile_native.contains("nativeBleRnodeState"));
    assert!(mobile_native.contains("take_pending_ble_request(&activity_operation, generation)"));
    assert!(mobile_native.contains("apply_ble_rnode_bridge_failed("));
    assert!(mobile_native.contains("failure_code: native_ble_failure_code(&code)"));
    assert!(!events.contains("RS.invoke('ble_rnode_bridge_failed'"));

    let bridge_failure = ble
        .split("pub async fn apply_ble_rnode_bridge_failed")
        .nth(1)
        .and_then(|tail| tail.split("pub async fn cancel_ble_connect").next())
        .expect("typed native bridge failure command");
    let token_accept = bridge_failure
        .find("take_active_ble_rnode_activity_operation(")
        .expect("exact operation acceptance");
    let rollback = bridge_failure
        .find("rollback_ble_rnode_context")
        .expect("backend-owned failure rollback");
    assert!(
        token_accept < rollback,
        "a stale rejected failure must not reach config rollback"
    );

    for product_event in [
        "ble_peer_discovered",
        "ble_peer_connected",
        "ble_peer_disconnected",
        "ble_peer_peripheral_unavailable",
        "auto_unavailable",
        "auto_carrier_state",
        "ble_rnode_passkey_prompt",
        "ble_rnode_pairing_finished",
        "mobile_hardware_state",
    ] {
        assert!(
            ble.contains(product_event)
                || interfaces.contains(product_event)
                || events.contains(product_event),
            "dedicated product stream {product_event} must remain"
        );
    }
}

#[test]
fn android_ble_operation_nonce_is_round_tripped_scoped_and_watchdog_owned() {
    let root = repo_root();
    let state =
        read_source(root.join("crates/ratspeak-runtime/src/state.rs")).expect("runtime state");
    let ble =
        read_source(root.join("crates/ratspeak-tauri/src/commands/ble.rs")).expect("BLE commands");
    let interfaces = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interface commands");
    let events = read_source(root.join("dashboard/static/js/tauri_events.js"))
        .expect("frontend event listeners");
    let main_activity = read_source(
        root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt"),
    )
    .expect("Android MainActivity");
    let gatt =
        read_source(root.join(
            "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakBleGatt.kt",
        ))
        .expect("Android GATT bridge");
    let native_bridge = read_source(root.join(
        "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakNativeBridge.kt",
    ))
    .expect("Android native bridge");
    let supervisor = read_source(root.join(
        "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakPlatformSupervisor.kt",
    ))
    .expect("Android platform supervisor");

    assert!(
        state.contains("BLE_RNODE_ACTIVITY_OPERATION_TTL: Duration = Duration::from_secs(240)")
    );
    assert!(state.contains("BleRnodeActivityOperationPhase::PendingNative"));
    assert!(state.contains("BleRnodeActivityOperationPhase::Initializing"));
    assert!(state.contains("BleRnodeActivityOperationPhase::Completing"));
    assert!(state.contains("claim_ble_rnode_activity_operation"));
    assert!(state.contains("claim_ble_rnode_activity_operation_completion"));
    assert!(state.contains("take_pending_ble_rnode_activity_operation"));
    assert!(state.contains("take_initializing_ble_rnode_activity_operation"));
    assert!(state.contains("take_completing_ble_rnode_activity_operation"));
    assert!(state.contains("rollback_context: Option<BleRnodeRollbackContext>"));
    assert!(state.contains("lifecycle_lease: Option<RNodeLifecycleOperationLease>"));
    assert!(state.contains("begin_ble_rnode_activity_operation_owned"));
    assert!(!state.contains("BleRnodeOperationCompletionSender"));
    assert!(state.contains("invalidate_ble_rnode_activity_operation_if_token"));
    assert!(state.contains("ble_completion_ownership_is_lost_when_new_operation_replaces_it"));
    assert!(state.contains("stale_ble_failure_cannot_take_newer_rollback_context"));

    assert!(ble.contains("claim_ble_rnode_activity_operation(&activity_operation)"));
    assert!(ble.contains("take_initializing_ble_rnode_activity_operation"));
    assert!(ble.contains("claim_ble_rnode_activity_operation_completion"));
    assert!(ble.contains("take_completing_ble_rnode_activity_operation"));
    assert!(ble.contains("disconnect_native_ble_rnode_operation"));
    assert!(ble.contains("apply_ble_rnode_bridge_ready("));
    assert_eq!(
        rust_call_blocks(
            &ble,
            "rns_runtime::reticulum::spawn_ble_rnode_runtime_native_with_config_and_options",
        )
        .len(),
        1
    );
    let readiness_calls = rust_call_blocks(&ble, "await_spawned_rnode_ready");
    assert_eq!(readiness_calls.len(), 1);
    assert!(readiness_calls[0].contains("rnode_activity_origin"));
    assert!(ble.contains("teardown_spawned_rnode_exact(&rns, &spawned)"));
    assert!(!ble.contains("online.load(std::sync::atomic::Ordering::SeqCst)"));

    assert!(interfaces.contains("start_or_replace_ble_rnode(NativeBleRnodeRequest"));
    assert!(interfaces.contains("activity_operation"));
    assert!(interfaces.contains("native_generation: context.origin().native_generation()"));
    assert!(!events.contains("ble_rnode_connect_native"));
    assert!(interfaces.contains("schedule_android_ble_rnode_operation_watchdog"));
    assert!(interfaces.contains("couple_android_ble_operation_to_rnode_lease"));
    assert!(interfaces.contains("begin_ble_rnode_activity_operation_owned"));
    // Resume/edit hand an Android BLE radio to the startup-owned supervisor
    // instead of a transaction that pauses or reverts it.
    assert!(interfaces.contains("state.begin_ble_rnode_activity_operation(activity_fence, None)"));
    assert!(interfaces.contains("Duration::from_secs(180)"));
    assert!(interfaces.contains("take_pending_ble_rnode_activity_operation"));
    assert!(interfaces.contains("rollback_fresh_lora_add_marker"));
    assert!(interfaces.contains("RnodeActivityOutcome::SetupTimedOut"));
    assert!(interfaces.contains("Some(\"setup_timeout\")"));

    assert!(!events.contains("result.activity_operation !== activityOperation"));
    assert!(!events.contains("_BLE_RNODE_NATIVE_TIMEOUT_MS"));
    assert!(!events.contains("disconnectBleDeviceForOperation"));
    assert!(events.contains("RS.listen('mobile_hardware_state'"));
    assert!(!events.contains("ble_rnode_bridge_ready"));
    assert!(!events.contains("ble_rnode_bridge_failed"));

    let bridge_ready = ble
        .split("pub async fn ble_rnode_bridge_ready")
        .nth(1)
        .and_then(|tail| tail.split("pub struct BleRnodeBridgeFailureArgs").next())
        .expect("Android BLE bridge-ready command");
    let readiness_failure = bridge_ready
        .split("Some(Err(failure)) => {")
        .nth(1)
        .and_then(|tail| tail.split("None => {").next())
        .expect("RNode readiness failure completion");
    let completion_claim = readiness_failure
        .find("claim_ble_rnode_activity_operation_completion")
        .expect("initialization completion claim");
    let teardown = readiness_failure
        .find("teardown_spawned_rnode_exact")
        .expect("exact readiness-failure teardown");
    let completion_take = readiness_failure
        .find("take_completing_ble_rnode_activity_operation")
        .expect("exact completion take");
    assert!(completion_claim < teardown && teardown < completion_take);
    assert!(bridge_ready.contains("clear_ble_rnode_rollback_context"));

    assert!(!main_activity.contains("fun connectBleDevice("));
    assert!(!main_activity.contains("fun disconnectBleDeviceForOperation("));
    assert!(native_bridge.contains("fun startOrReplaceBleRnode("));
    assert!(native_bridge.contains("operationToken: String"));
    assert!(native_bridge.contains("installedGeneration: Long"));
    assert!(supervisor.contains("requestUsbPermissionForSelector"));
    assert!(native_bridge.contains("nativeBleRnodeState("));
    assert!(native_bridge.contains("operationToken"));
    assert!(native_bridge.contains("installedGeneration"));
    assert!(!gatt.contains("WebView"));
    assert!(gatt.contains("const val ERR_BOND_TIMEOUT = \"ERR_BOND_TIMEOUT\""));
    assert!(gatt.contains("$ERR_PAIRING_MODE $ERR_BOND_TIMEOUT Bonding timed out"));
    assert!(ble.contains("enum BleRnodeNativeFailureCode"));
    assert!(ble.contains("BondTimeout"));
    assert!(ble.contains("SetupTimeout"));
    assert!(!ble.contains("pub timed_out: bool"));
}

#[test]
fn interface_command_lifecycles_use_origin_fences_truthful_terminals_and_scoped_auto_events() {
    let root = repo_root();
    let ble =
        read_source(root.join("crates/ratspeak-tauri/src/commands/ble.rs")).expect("BLE commands");
    let shared =
        read_source(root.join("crates/ratspeak-tauri/src/commands/shared.rs")).expect("shared");
    let interfaces = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interface commands");
    let rns_config =
        read_source(root.join("crates/ratspeak-runtime/src/rns_config.rs")).expect("rns config");

    let expiry = ble
        .split("fn schedule_ble_peer_expiry")
        .nth(1)
        .and_then(|tail| tail.split("#[tauri::command]").next())
        .expect("BLE Peer expiry scheduler");
    assert!(expiry.contains("activity_fence: ActivityRequestFence"));
    assert!(!expiry.contains("activity_request_fence()"));
    assert!(
        expiry
            .contains("let changed = disable_ble_peer_inner_if_expiry(&state3, expires_at).await")
    );
    assert!(ble.contains("InterfaceTimeoutReason::Setup"));
    assert!(ble.contains("if changed {\n            record_interface_activity"));
    assert!(shared.contains("pub(crate) async fn disable_ble_peer_inner"));
    assert!(shared.contains("pub(crate) async fn disable_ble_peer_inner_if_expiry"));
    assert!(shared.contains("was_requested || had_live_interface"));
    assert!(rns_config.contains("pub enum RemoveInterfaceOutcome"));
    assert!(rns_config.contains("pub fn remove_interface_checked"));
    assert!(rns_config.contains("if !removed {"));
    assert!(rns_config.contains("RemoveInterfaceOutcome::NotFound"));

    let cancel_ble = ble
        .split("pub async fn cancel_ble_connect")
        .nth(1)
        .and_then(|tail| tail.split("pub async fn disconnect_ble_rnode").next())
        .expect("BLE cancellation command");
    assert!(!cancel_ble.contains("rollback_only"));
    let cancellation_lease = cancel_ble
        .find("state_arc.begin_ble_rnode_activity_cancellation()")
        .expect("user cancellation lease");
    let exact_rollback = cancel_ble
        .find("rollback_ble_rnode_context")
        .expect("exact Android cancellation rollback");
    assert!(
        !cancel_ble.contains("rollback_current_fresh_lora_add"),
        "cancellation without an exact operation owner must not delete a same-name replacement"
    );
    let teardown_spawn = cancel_ble
        .find("tokio::spawn")
        .expect("awaited runtime teardown spawn");
    let teardown_claim = cancel_ble
        .find("claim_ble_rnode_activity_cancellation")
        .expect("exact cancellation teardown claim");
    let runtime_teardown = cancel_ble
        .find("teardown_ble_rnode_interface")
        .expect("exact-id runtime teardown");
    let terminal_take = cancel_ble
        .find("take_completing_ble_rnode_activity_cancellation")
        .expect("post-await cancellation terminal take");
    let terminal_status = terminal_take
        + cancel_ble[terminal_take..]
            .find("BLE connect for")
            .expect("post-teardown cancellation terminal status");
    assert!(
        cancellation_lease < exact_rollback
            && exact_rollback < teardown_spawn
            && teardown_spawn < teardown_claim
            && teardown_claim < runtime_teardown
            && runtime_teardown < terminal_take
            && terminal_take < terminal_status,
        "cancellation must own exact rollback, teardown, and terminal publication"
    );
    assert!(shared.contains("const FRESH_LORA_ADD_TTL"));
    assert!(shared.contains("const MAX_FRESH_LORA_ADDS"));
    assert!(shared.contains("type FreshLoraAddKey = (PathBuf, String)"));
    assert!(shared.contains("struct FreshLoraAddEntry"));
    assert!(shared.contains("entry.marker == expected_marker"));
    assert!(shared.contains("rollback_fresh_lora_add_marker"));
    assert!(!shared.contains("rollback_current_fresh_lora_add"));
    assert!(shared.contains("fresh_lora_success_and_edit_clear_delete_authorization"));
    assert!(shared.contains("stale_same_name_marker_cannot_delete_replacement_config"));
    let atomic_rollback = shared
        .split("pub(crate) fn rollback_fresh_lora_add_marker")
        .nth(1)
        .and_then(|tail| tail.split("pub(crate) fn remove_stored_file_refs").next())
        .expect("atomic versioned fresh-add rollback");
    assert!(atomic_rollback.contains("with_rns_config_lock"));
    assert!(atomic_rollback.contains("take_fresh_lora_add"));
    assert!(atomic_rollback.contains("remove_interface_checked"));

    let disconnect_ble = ble
        .split("pub async fn disconnect_ble_rnode")
        .nth(1)
        .and_then(|tail| tail.split("#[cfg(test)]").next())
        .expect("BLE RNode disconnect command");
    assert!(disconnect_ble.contains("with_rns_config_lock"));
    assert!(disconnect_ble.contains("begin_rnode_lifecycle_operation"));
    assert!(disconnect_ble.contains("snapshot_interface_block"));
    assert!(disconnect_ble.contains("remove_interface_block_if_revision"));
    assert!(disconnect_ble.contains("captured_interface_id"));
    assert!(disconnect_ble.contains("is_current_rnode_lifecycle_operation"));
    assert!(disconnect_ble.contains("RemoveInterfaceOutcome::Removed"));
    assert!(disconnect_ble.contains("RemoveInterfaceOutcome::NotFound"));
    assert!(disconnect_ble.contains("RemoveInterfaceOutcome::WriteFailed"));

    let add_lora = interfaces
        .split("pub async fn add_lora_interface")
        .nth(1)
        .and_then(|tail| tail.split("pub struct UpdateLoraArgs").next())
        .expect("add_lora command");
    for outcome in [
        "RnodeActivityOutcome::Configured",
        "RnodeActivityOutcome::Connecting",
        "RnodeActivityOutcome::Online",
        "RnodeActivityOutcome::ConfigureFailed",
        "RnodeActivityOutcome::ConnectFailed",
        "RnodeActivityOutcome::PairingTimedOut",
        "RnodeActivityOutcome::StartupTimedOut",
        "RnodeActivityOutcome::RuntimeFailed",
    ] {
        assert!(
            add_lora.contains(outcome),
            "add_lora transport matrix is missing {outcome}"
        );
    }
    assert_eq!(
        rust_call_blocks(
            add_lora,
            "rns_runtime::reticulum::spawn_ble_rnode_runtime_observed_with_options",
        )
        .len(),
        1
    );
    assert_eq!(
        rust_call_blocks(
            add_lora,
            "rns_runtime::reticulum::spawn_rnode_runtime_observed_with_options",
        )
        .len(),
        1
    );
    assert_eq!(
        rust_call_blocks(
            add_lora,
            "rns_runtime::reticulum::spawn_android_usb_rnode_runtime_with_config_and_options",
        )
        .len(),
        1
    );
    assert!(add_lora.contains("await_owned_rnode_ready"));
    assert!(!add_lora.contains("online.load(std::sync::atomic::Ordering::SeqCst)"));
    assert!(interfaces.contains("teardown_spawned_rnode_exact(handle, spawned)"));
    let freshness_transaction = add_lora
        .split("if !config_written")
        .next()
        .expect("fresh BLE add config transaction");
    assert!(freshness_transaction.contains("with_rns_config_lock"));
    assert!(freshness_transaction.contains("begin_rnode_lifecycle_operation"));
    assert!(freshness_transaction.contains("deferred_fresh_ble_config"));
    assert!(freshness_transaction.contains("port.starts_with(\"ble://\")"));
    let stale_clear = freshness_transaction
        .find("mark_lora_add_freshness(&config_dir, &name, false)")
        .expect("stale marker clear");
    let config_write = freshness_transaction
        .find("crate::rns_config::add_rnode_interface")
        .expect("RNode config write");
    let marker_install = freshness_transaction
        .rfind("mark_lora_add_freshness(&config_dir, &name, fresh_add)")
        .expect("versioned marker install");
    assert!(stale_clear < config_write && config_write < marker_install);
    assert!(add_lora.contains("clear_fresh_lora_add_marker"));
    assert!(add_lora.contains("rollback_fresh_lora_add_marker"));
    let readiness = add_lora
        .find("await_owned_rnode_ready")
        .expect("observed readiness boundary");
    let deferred_commit = add_lora
        .rfind("crate::rns_config::add_rnode_interface")
        .expect("post-readiness fresh BLE config commit");
    assert!(
        readiness < deferred_commit,
        "a fresh desktop BLE interface must not persist before protocol Ready"
    );
    let commit_tail = &add_lora[deferred_commit.saturating_sub(1_000)..];
    assert!(commit_tail.contains("with_rns_config_lock"));
    assert!(commit_tail.contains("is_current_rnode_lifecycle_operation"));
    assert!(commit_tail.contains("find_config_interface_with_group"));
    assert!(commit_tail.contains("teardown_spawned_rnode_exact"));

    let update_lora = interfaces
        .split("pub async fn update_lora_interface")
        .nth(1)
        .and_then(|tail| tail.split("pub async fn remove_lora_interface").next())
        .expect("update_lora command");
    assert!(update_lora.contains("mark_lora_add_freshness"));
    assert!(update_lora.contains("&old_name"));
    assert!(update_lora.contains("&name"));

    // A USB and a Bluetooth radio are kept side by side: adding one never stops
    // or deletes the other, and only one Bluetooth radio stays enabled.
    for gone in [
        "teardown_rnode_handoff_broadcast",
        "rnode_handoff_prefix_for_port",
        "RnodeHandoffTarget",
    ] {
        assert!(!interfaces.contains(gone), "{gone}");
    }
    assert!(!rns_config.contains("pub fn rnode_names_with_port_prefix("));
    assert!(!add_lora.contains("remove_interface_block_if_revision"));
    assert!(add_lora.contains(".begin_rnode_lifecycle_operation([&name])"));
    assert!(add_lora.contains("reject_android_ble_owner_conflict(&config_dir, &name, &port)?;"));
    assert!(
        update_lora.contains("reject_android_ble_owner_conflict(&config_dir, &old_name, &port)?;")
    );
    let ble_owner = rust_function_block(&interfaces, "reject_android_ble_owner_conflict");
    assert!(ble_owner.contains("if !requested_port.starts_with(\"ble://\")"));
    assert!(ble_owner.contains("enabled_rnode_names_with_port_prefix(config_dir, \"ble://\")"));
    assert!(ble_owner.contains("Pause, edit, or remove the existing Bluetooth RNode first"));
    // The app asks to pause the other Bluetooth RNode before connecting, instead of failing.
    let root = repo_root();
    let modals = read_source(root.join("dashboard/static/js/modals.js")).expect("radio dialogs");
    assert!(modals.contains("return ok && _pauseBleRnodeInTheWay(bleOwner, name);"));
    assert!(modals.contains("String(iface.port || '').indexOf('ble://') === 0"));
    assert!(
        modals.contains(
            "RS.invoke('pause_interface', { args: { name: other, iface_type: 'rnode' } })"
        )
    );
    // A progress dialog only follows its own operation, and never shows an empty error.
    let events =
        read_source(root.join("dashboard/static/js/tauri_events.js")).expect("frontend events");
    assert!(
        events
            .contains("(!progressDialog.operation || progressDialog.operation === data.operation)")
    );
    let dialogs = read_source(root.join("dashboard/static/js/dialogs.js")).expect("dialogs");
    assert!(dialogs.contains("operation: opts.operation || null"));
    assert!(dialogs.contains("finish('x-circle', 'error', text ||"));

    let remove_lora = interfaces
        .split("pub async fn remove_lora_interface")
        .nth(1)
        .and_then(|tail| tail.split("pub async fn enable_auto_interface").next())
        .expect("RNode removal command");
    assert!(remove_lora.contains("with_rns_config_lock"));
    assert!(remove_lora.contains("begin_rnode_lifecycle_operation"));
    assert!(remove_lora.contains("snapshot_interface_block"));
    assert!(remove_lora.contains("remove_interface_block_if_revision"));
    assert!(remove_lora.contains("teardown_live_interface_by_name"));
    assert!(remove_lora.contains("InterfaceBlockCasOutcome::Applied"));
    assert!(remove_lora.contains("InterfaceBlockCasOutcome::NotFound"));
    assert!(remove_lora.contains("InterfaceBlockCasOutcome::WriteFailed"));

    let enable_auto = interfaces
        .split("pub async fn enable_auto_interface")
        .nth(1)
        .and_then(|tail| tail.split("pub async fn disable_auto_interface").next())
        .expect("enable_auto command");
    let subscribe = enable_auto
        .find("let mut initial_auto_events = rns_interface::auto::subscribe_auto_events()")
        .expect("command-scoped Auto subscriber");
    let spawn = enable_auto
        .find("spawn_auto_interface_runtime_with_config")
        .expect("Auto spawn");
    assert!(
        subscribe < spawn,
        "Auto must subscribe before its owned spawn"
    );
    assert!(enable_auto.contains("drain_initial_auto_join_failure"));
    assert!(enable_auto.contains("AutoActivityOutcome::MulticastUnavailable"));
    assert!(enable_auto.contains("AutoActivityOutcome::TimedOut"));
}

#[test]
fn diagnostic_file_writer_is_bounded_nonblocking_and_lifetime_scoped() {
    let root = repo_root();
    let shell = read_source(root.join("src-tauri/src/lib.rs")).expect("app shell");
    let writer = read_source(root.join("crates/ratspeak-tauri/src/diagnostic_writer.rs"))
        .expect("bounded diagnostic writer");

    assert!(!shell.contains("tracing_appender::rolling::daily"));
    assert!(!shell.contains("PathBuf::from(\".\")"));
    assert!(shell.contains("diagnostic_writer::DiagnosticFileRuntime::start("));
    assert!(shell.contains("let mut tracing_guard = init_tracing();"));
    assert!(
        shell.contains("file: Option<ratspeak_tauri::diagnostic_writer::DiagnosticFileRuntime>")
    );
    assert!(shell.contains("app.manage(dropped);"));
    assert!(shell.contains("tracing_guard.shutdown();"));

    for contract in [
        "pub const ACTIVE_LOG_NAME: &str = \"ratspeak.log\";",
        "pub const ARCHIVE_COUNT: usize = 4;",
        "pub const MAX_FILE_BYTES: u64 = 8 * 1024 * 1024;",
        "pub const MAX_RECORD_BYTES: usize = 16 * 1024;",
        "pub const WRITER_QUEUE_RECORDS: usize = 2_048;",
        "mpsc::sync_channel(queue_records)",
        "try_send(WorkerMessage::Record(record))",
        "WorkerMessage::Shutdown",
        "pub fn dropped_counter(&self) -> DroppedLogLines",
        "pub fn shutdown(mut self) -> io::Result<()>",
        "metadata.file_type().is_symlink()",
        "metadata_is_reparse_point",
        "options.create_new(create_new)",
        "options.custom_flags(libc::O_NOFOLLOW)",
        "options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)",
    ] {
        assert!(
            writer.contains(contract),
            "missing writer contract {contract:?}"
        );
    }
    assert!(!writer.contains("read_dir("));
    assert!(!writer.contains("glob("));
}

#[test]
fn process_diagnostics_sources_do_not_reintroduce_sensitive_trace_fields() {
    let root = repo_root();
    let mut files = Vec::new();
    collect_files(&root.join("crates"), &mut files);
    collect_files(&root.join("src-tauri/src"), &mut files);

    let forbidden = [
        "app_id = %",
        "backup = %",
        "command = %",
        "content = %",
        "endpoint = %",
        "error = %",
        "error = ?",
        "err = %",
        "err = ?",
        "event = %",
        "fallback = %",
        "file_name = %",
        "greeting = %",
        "interface = %",
        "label = %",
        "nickname = %",
        "path = %",
        "payload = %",
        "response = ?",
        "secret = %",
        "session_id = %",
        "stored = %",
        "stored_name = %",
        "title = %",
        "token = %",
        "topic = %",
        "uri = %",
        "url = %",
    ];

    for path in files.into_iter().filter(|path| {
        path.extension().and_then(|extension| extension.to_str()) == Some("rs")
            && !path
                .components()
                .any(|component| component.as_os_str() == "tests")
    }) {
        let source = read_source(&path).expect("Rust source");
        for pattern in forbidden {
            assert!(
                !source.contains(pattern),
                "{} contains prohibited diagnostics field pattern {pattern:?}",
                path.display()
            );
        }
        for shorthand in [
            "tracing::trace!(%hash",
            "tracing::debug!(%hash",
            "tracing::info!(%hash",
            "tracing::warn!(%hash",
            "tracing::error!(%hash",
            "tracing::trace!(%dest_hash",
            "tracing::debug!(%dest_hash",
            "tracing::info!(%dest_hash",
            "tracing::warn!(%dest_hash",
            "tracing::error!(%dest_hash",
        ] {
            assert!(
                !source.contains(shorthand),
                "{} contains unreviewed full-identifier shorthand {shorthand:?}",
                path.display()
            );
        }
    }
}

#[test]
fn linux_wayland_webkit_startup_keeps_blank_window_workaround() {
    let source = read_source(repo_root().join("src-tauri/src/lib.rs")).expect("app shell");

    assert!(source.contains("fn apply_linux_webkit_rendering_workarounds()"));
    assert!(source.contains("WEBKIT_DISABLE_DMABUF_RENDERER"));
    assert!(source.contains("RATSPEAK_DISABLE_WEBKIT_DMABUF_WORKAROUND"));

    // WEBKIT_DISABLE_DMABUF_RENDERER only selects the legacy renderer on
    // WebKitGTK < 2.46; on 2.46+ it disables hardware acceleration outright
    // (gray windows on smithay compositors / NixOS). The workaround must stay
    // version-gated on the runtime WebKit.
    assert!(source.contains("fn should_disable_webkit_dmabuf("));
    assert!(source.contains("webkit_get_major_version"));
    assert!(source.contains("webkit_version < (2, 46)"));

    // Session detection lives in the shared window_prefs module.
    let prefs = read_source(repo_root().join("crates/ratspeak-tauri/src/window_prefs.rs"))
        .expect("window prefs");
    assert!(prefs.contains("WAYLAND_DISPLAY"));
    assert!(prefs.contains("XDG_SESSION_TYPE"));

    let workaround_pos = source
        .find("let linux_webkit_dmabuf_workaround = apply_linux_webkit_rendering_workarounds();")
        .expect("workaround applied at process startup");
    let tracing_pos = source
        .find("let mut tracing_guard = init_tracing();")
        .expect("tracing initialization");
    let builder_pos = source
        .find("tauri::Builder::default()")
        .expect("tauri builder construction");
    let context_pos = source
        .find("let context = tauri::generate_context!();")
        .expect("generated Tauri application context");
    let build_pos = source.find(".build(context)").expect("tauri app build");
    let run_pos = source.find("app.run(").expect("tauri app run");
    assert!(
        workaround_pos < builder_pos
            && builder_pos < context_pos
            && context_pos < build_pos
            && build_pos < tracing_pos
            && tracing_pos < run_pos,
        "apply the WebKit environment workaround before context/build, but initialize file tracing only after single-instance build and before run"
    );

    // --webview-diag must exit before any webview/env mutation side effects.
    let diag_pos = source
        .find("\"--webview-diag\"")
        .expect("webview diagnostics flag");
    assert!(
        diag_pos < workaround_pos,
        "--webview-diag must be handled before the workaround/builder run"
    );
}

#[test]
fn linux_window_decorations_preference_is_wired_end_to_end() {
    let root = repo_root();
    let shell = read_source(root.join("src-tauri/src/lib.rs")).expect("app shell");
    let prefs =
        read_source(root.join("crates/ratspeak-tauri/src/window_prefs.rs")).expect("window prefs");
    let commands = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    let settings_js =
        read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    let index = read_source(root.join("dashboard/index.html")).expect("index html");

    // Resolver: explicit on/off override; auto only reacts to tiling Wayland.
    assert!(prefs.contains("fn resolve_window_decorations"));
    assert!(prefs.contains("SWAYSOCK"));
    assert!(prefs.contains("NIRI_SOCKET"));
    assert!(prefs.contains("HYPRLAND_INSTANCE_SIGNATURE"));

    // Shell: preference read before the window is built, applied at builder
    // time, and live through the command on X11 only.
    assert!(shell.contains("window_decorations"));
    assert!(shell.contains(".decorations(decorations)"));
    assert!(shell.contains("fn set_window_decorations("));
    assert!(shell.contains("set_window_decorations,"));
    // Wayland decorations are fixed at window creation, so the reply says when a restart applies them.
    assert!(shell.contains("\"restart_required\": restart_required"));
    assert!(settings_js.contains("result.restart_required"));

    // Devtools must be reachable in release builds for field diagnostics.
    assert!(shell.contains(".devtools(diagnostics_enabled() || developer_mode)"));

    // Settings surface: payload field + frontend control.
    assert!(commands.contains("\"window_decorations\": window_decorations"));
    assert!(settings_js.contains("set_window_decorations"));
    assert!(settings_js.contains("initWindowDecorationsToggle"));
    assert!(index.contains(r#"id="settings-window-decorations-seg""#));
    assert!(index.contains("Changes below apply after Ratspeak restarts."));
}

#[test]
fn mobile_window_inspection_is_explicit_on_cold_start_and_reattachment() {
    let root = repo_root();
    let shell = read_source(root.join("src-tauri/src/lib.rs")).expect("app shell");
    let lifecycle =
        read_source(root.join("src-tauri/src/android_lifecycle.rs")).expect("Android lifecycle");
    let builder = shell
        .split("fn main_window_builder(")
        .nth(1)
        .expect("common window builder")
        .split("#[cfg(target_os = \"linux\")]")
        .next()
        .unwrap();
    assert!(builder.contains("#[cfg(any(target_os = \"android\", target_os = \"ios\"))]"));
    assert!(builder.contains(".devtools(mobile_webview_devtools_enabled("));
    assert!(builder.contains("cfg!(debug_assertions)"));
    assert!(builder.contains("diagnostics_enabled()"));
    assert!(shell.contains("let window = main_window_builder(&handle);"));
    assert!(lifecycle.contains("crate::main_window_builder(&restore_app).build()"));
    // Desktop field diagnostics keep their existing opt-in and feature support.
    assert!(shell.contains(".devtools(diagnostics_enabled() || developer_mode)"));
}

/// A core that cannot start manages no AppState, so no command can run. The
/// window still opens, cold or reattached, and shows the failure.
#[test]
fn a_failed_start_shows_its_screen_without_command_state() {
    let root = repo_root();
    let shell = read_source(root.join("src-tauri/src/lib.rs")).expect("app shell");

    assert!(!shell.contains("Failed to start Ratspeak core"));
    let setup = shell.split(".setup(|app| {").nth(1).expect("setup closure");
    let failure = setup
        .find("Err(failure) => {")
        .expect("startup failure branch");
    let managed = setup
        .find("app.manage(failure.error);")
        .expect("startup failure is managed for the window");
    let window = setup
        .find("let window = main_window_builder(&handle);")
        .expect("main window");
    assert!(failure < managed && managed < window);

    let builder = shell
        .split("fn main_window_builder(")
        .nth(1)
        .expect("common window builder")
        .split("#[cfg(target_os = \"linux\")]")
        .next()
        .unwrap();
    assert!(builder.contains("try_state::<ratspeak_tauri::StartupError>()"));
    assert!(builder.contains("window.__RATSPEAK_STARTUP_ERROR__ = "));

    // Closing the screen quits instead of hiding a process that holds nothing.
    let close = shell
        .split("event: tauri::WindowEvent::CloseRequested { api, .. },")
        .nth(1)
        .and_then(|tail| tail.split("api.prevent_close();").next())
        .expect("desktop close handler");
    assert!(close.contains("try_state::<ratspeak_tauri::StartupError>()"));
    assert!(close.contains(".is_none()"));
}

/// Tauri runs `setup` inside `run`, so diagnostics start before the profile
/// opens. A failed start is logged where setup handles it, under fields the
/// diagnostics filter keeps, and nothing before `run` looks for one.
#[test]
fn a_failed_start_is_logged_with_its_step_and_io_kind() {
    let root = repo_root();
    let shell = read_source(root.join("src-tauri/src/lib.rs")).expect("app shell");

    let setup = shell.split(".setup(|app| {").nth(1).expect("setup closure");
    assert!(setup.contains("ratspeak_tauri::init_core("));
    assert_eq!(shell.matches("ratspeak_tauri::init_core(").count(), 1);
    let failure = setup
        .split("Err(failure) => {")
        .nth(1)
        .and_then(|tail| tail.split("None").next())
        .expect("startup failure branch");
    let logged = failure.find("tracing::error!(").expect("failure is logged");
    assert!(failure.contains("reason = failure.step"));
    assert!(failure.contains("kind = ?failure.kind"));
    assert!(logged < failure.find("app.manage(failure.error);").unwrap());

    let build = shell.find(".build(context)").unwrap();
    let tracing = shell
        .find("let mut tracing_guard = init_tracing();")
        .unwrap();
    let run = shell.find("app.run(|app_handle, event| {").unwrap();
    assert!(build < tracing && tracing < run);
    assert!(!shell[tracing..run].contains("StartupError"));
}

/// A core that failed to start keeps nothing running on Android: the session
/// is not retained when its task closes, and the foreground service stops and
/// stays stopped, so closing the app ends the process.
#[test]
fn a_failed_start_leaves_no_android_session_or_service() {
    let root = repo_root();
    let read = |path: &str| read_source(root.join(path)).expect(path);
    let kotlin = "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/";
    let lifecycle = read("src-tauri/src/android_lifecycle.rs");
    let shell = read("src-tauri/src/lib.rs");
    let native = read("src-tauri/src/mobile_native.rs");
    let bridge = read(&format!("{kotlin}RatspeakNativeBridge.kt"));
    let service = read(&format!("{kotlin}RatspeakService.kt"));
    let activity = read(&format!("{kotlin}MainActivity.kt"));
    let boundaries = read("scripts/release/android-jni-boundaries.json");

    let ready = lifecycle
        .split("tauri::RunEvent::Ready => {")
        .nth(1)
        .and_then(|tail| tail.split("tauri::RunEvent::ExitRequested").next())
        .expect("Ready handling");
    let guard = ready
        .find("try_state::<ratspeak_tauri::StartupError>()")
        .expect("a failed start is not retained");
    assert!(guard < ready.find("NativeLifecycleEvent::Ready").unwrap());

    let failure = shell
        .split("Err(failure) => {")
        .nth(1)
        .and_then(|tail| tail.split("None").next())
        .expect("startup failure branch");
    assert!(failure.contains("mobile_native::report_startup_failure();"));
    assert!(native.contains("\"reportStartupFailure\""));
    assert!(boundaries.contains("[\"reportStartupFailure\", \"()V\"]"));
    assert!(bridge.contains("fun reportStartupFailure()"));
    assert!(service.contains("fun stopActive()"));

    let create = service
        .split("override fun onCreate()")
        .nth(1)
        .and_then(|tail| tail.split("sessionAdmitted = true").next())
        .expect("service admission");
    assert!(create.contains(
        "if (!RatspeakNativeBridge.hasActivitySession() || RatspeakNativeBridge.coreStartupFailed)"
    ));
    let start = activity
        .find("ContextCompat.startForegroundService(this, serviceIntent)")
        .unwrap();
    assert!(activity[..start].contains("if (!RatspeakNativeBridge.coreStartupFailed)"));
    // That guarded start is the Activity's only way to start the service.
    assert_eq!(activity.matches("startForegroundService(").count(), 1);
    assert!(!activity.contains("startService("));
}

/// On Android 12+ Back and Home only move a task to the background. A failed
/// start closes instead whenever it is left, so opening Ratspeak again starts
/// a fresh process.
#[test]
fn a_failed_start_closes_when_left_on_android() {
    let activity = read_source(
        repo_root()
            .join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt"),
    )
    .expect("Android MainActivity");

    let back = activity
        .split("override fun handleOnBackPressed()")
        .nth(1)
        .and_then(|tail| tail.split("dispatchBackToWebView()").next())
        .expect("app back handling");
    assert!(back.contains("if (RatspeakNativeBridge.coreStartupFailed)"));
    assert!(back.contains("finishAndRemoveTask()"));

    let stop = activity
        .split("override fun onStop()")
        .nth(1)
        .and_then(|tail| tail.split("\n    }\n").next())
        .expect("Activity stop handling");
    assert!(
        stop.contains("if (RatspeakNativeBridge.coreStartupFailed && !isChangingConfigurations)")
    );
    assert!(stop.contains("finishAndRemoveTask()"));
}

/// A profile on a filesystem that cannot lock opens with a warning beside the
/// storage warning; the lock itself is covered by the runtime's tests.
#[test]
fn an_unenforced_profile_lock_is_shown_beside_the_storage_warning() {
    let root = repo_root();
    let system = read_source(root.join("crates/ratspeak-tauri/src/commands/system.rs"))
        .expect("system commands");
    let events =
        read_source(root.join("dashboard/static/js/tauri_events.js")).expect("frontend events");

    let progress = system
        .split("pub async fn api_startup_progress(")
        .nth(1)
        .and_then(|tail| tail.split("#[tauri::command]").next())
        .expect("startup progress command");
    assert!(progress.contains("\"storage_warning\": storage_warning("));
    assert!(progress.contains("\"profile_lock_warning\": profile_lock_warning("));
    assert!(system.contains("ratspeak_runtime::owner_lock::unenforced("));
    assert!(events.contains("showToast(data.profile_lock_warning, 'toast-warning', 5000);"));
}

/// First run ticks its steps from polled startup stages, so the setup
/// session's "ready" must be gone before the restart command replies, and a
/// restart refused at the lifecycle boundary must end in the error stage.
#[test]
fn setup_restart_marks_its_stage_before_replying() {
    let system = read_source(repo_root().join("crates/ratspeak-tauri/src/commands/system.rs"))
        .expect("system commands");
    let restart = rust_function_block(&system, "api_setup_restart");
    let marked = restart
        .find("state.set_startup_stage(\"checking\");")
        .expect("restart marks its stage");
    let spawned = restart.find("tokio::spawn(").expect("restart task");
    assert!(marked < spawned);
    assert!(restart.contains("st.set_startup_stage(\"error\");"));
}

#[test]
fn modal_action_footers_use_shared_dialog_buttons() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("index html");
    let identity_js =
        read_source(root.join("dashboard/static/js/identity.js")).expect("identity js");
    let modals_css =
        read_source(root.join("dashboard/static/css/08-modals.css")).expect("modals css");

    // Identity dialogs open in the kit shell; there is no static identity sheet.
    assert!(!index.contains(r#"id="identity-modal""#));
    let shell = identity_js
        .split("function showIdentityModal(")
        .nth(1)
        .and_then(|tail| tail.split("\nfunction closeIdentityModal(").next())
        .expect("identity dialog shell");
    assert!(shell.contains("RS.kit.dialog({"));
    assert!(
        shell.contains(r#"class="ui-btn ui-btn--quiet ui-desk-only" id="identity-modal-cancel""#)
    );
    assert!(shell.contains(r#"'<button type="button" class="ui-btn ui-btn--primary' + (danger ? ' ui-btn--danger' : '') + '" id="identity-modal-confirm">'"#));
    assert!(!identity_js.contains("confirmBtn.className = confirmClass || 'nr-btn'"));

    assert!(modals_css.contains(".bottom-sheet-footer {\n    display: flex;\n    justify-content: flex-end;\n    flex-wrap: wrap;"));
    assert!(modals_css.contains("min-width: 96px;"));
    assert!(modals_css.contains(".rs-dialog-cancel:disabled,"));
}

#[test]
fn app_sources_do_not_write_direct_stdout_or_stderr_logs() {
    let root = repo_root();
    let mut files = Vec::new();
    for rel in [
        "src-tauri/src",
        "crates/ratspeak-core/src",
        "crates/ratspeak-db/src",
        "crates/ratspeak-runtime/src",
        "crates/ratspeak-tauri/src",
    ] {
        collect_files(&root.join(rel), &mut files);
    }

    for path in files {
        if path.extension().and_then(|e| e.to_str()) != Some("rs") {
            continue;
        }
        let mut source = read_source(&path).expect("source file");
        // Normalize separators so the carve-out below matches on Windows too.
        let rel = path
            .strip_prefix(&root)
            .unwrap_or(&path)
            .display()
            .to_string()
            .replace('\\', "/");

        // Sole sanctioned stderr exception: `--webview-diag` prints the
        // rendering environment by design — it must work without the tracing
        // opt-in, before any subscriber exists. Everything else stays on
        // tracing. The excised region must still never touch stdout.
        if rel.ends_with("src-tauri/src/lib.rs") {
            let start = source
                .find("fn print_webview_diagnostics()")
                .expect("webview diagnostics printer present");
            let end = source[start..]
                .find("\nfn ")
                .map(|offset| start + offset)
                .expect("function following the diagnostics printer");
            // `eprintln!(` contains the `println!(` substring; strip stderr
            // prints first so only genuine stdout prints can trip this.
            let diag_without_stderr = source[start..end].replace("eprintln!(", "");
            assert!(
                !diag_without_stderr.contains("println!("),
                "print_webview_diagnostics must write to stderr, not stdout"
            );
            source.replace_range(start..end, "");
        }

        assert!(
            !source.contains("println!("),
            "{rel} must not print to stdout"
        );
        assert!(
            !source.contains("eprintln!("),
            "{rel} must not print to stderr"
        );
    }
}

/// The function a line belongs to, and whether that function is a test.
fn enclosing_fn(lines: &[&str], index: usize) -> Option<(String, bool)> {
    let signature = |line: &str| {
        let mut rest = line.trim_start();
        for prefix in ["pub(crate) ", "pub(super) ", "pub ", "async "] {
            rest = rest.strip_prefix(prefix).unwrap_or(rest);
        }
        rest = rest.strip_prefix("async ").unwrap_or(rest);
        rest.strip_prefix("fn ").map(|tail| {
            tail.split(|c: char| !c.is_alphanumeric() && c != '_')
                .next()
                .unwrap_or_default()
                .to_owned()
        })
    };
    let (at, name) = lines[..=index]
        .iter()
        .enumerate()
        .rev()
        .find_map(|(at, line)| signature(line).map(|name| (at, name)))?;
    let is_test = lines[..at]
        .iter()
        .rev()
        .take_while(|line| {
            let line = line.trim_start();
            line.starts_with("#[") || line.starts_with("//")
        })
        .any(|line| {
            let line = line.trim_start();
            line.starts_with("#[test]") || line.starts_with("#[tokio::test")
        });
    Some((name, is_test))
}

/// A fenced request is refused when a transition ran since it began, so only
/// a real transition (identity, runtime or Activity capture) takes the
/// lifecycle lock as one. Everything else takes `lock_routine`.
#[test]
fn only_real_transitions_take_the_lifecycle_lock_as_a_transition() {
    let root = repo_root();
    let mut files = Vec::new();
    for dir in [
        "crates/ratspeak-runtime/src",
        "crates/ratspeak-tauri/src",
        "src-tauri/src",
    ] {
        collect_files(&root.join(dir), &mut files);
    }
    let mut transitions = Vec::new();
    for path in files {
        if path.extension().and_then(|e| e.to_str()) != Some("rs") {
            continue;
        }
        let source = read_source(&path).expect("source file");
        let lines: Vec<&str> = source.lines().collect();
        let rel = path
            .strip_prefix(&root)
            .unwrap_or(&path)
            .display()
            .to_string()
            .replace('\\', "/");
        for (index, line) in lines.iter().enumerate() {
            if !line.contains("identity_switch_lock.lock()")
                && !line.contains("identity_switch_lock.lock_owned()")
            {
                continue;
            }
            let (name, is_test) = enclosing_fn(&lines, index)
                .unwrap_or_else(|| panic!("{rel}:{} is outside a function", index + 1));
            if !is_test {
                transitions.push(format!("{rel} {name}"));
            }
        }
    }
    transitions.sort();
    assert_eq!(
        transitions,
        [
            "crates/ratspeak-runtime/src/lib.rs lock_protected_session",
            "crates/ratspeak-runtime/src/lib.rs restart_rns_lxmf",
            "crates/ratspeak-runtime/src/network_ownership.rs apply",
            "crates/ratspeak-runtime/src/propagation_recovery.rs recover_host",
            "crates/ratspeak-tauri/src/commands/activity.rs activity_clear",
            "crates/ratspeak-tauri/src/commands/activity.rs activity_resume",
            "crates/ratspeak-tauri/src/commands/activity.rs activity_set_profile",
            "crates/ratspeak-tauri/src/commands/activity.rs activity_start",
            "crates/ratspeak-tauri/src/commands/activity.rs activity_stop",
            "crates/ratspeak-tauri/src/commands/identity.rs acquire_identity_mutation",
            "crates/ratspeak-tauri/src/commands/identity.rs api_delete_identity",
            "crates/ratspeak-tauri/src/commands/identity.rs remove_identity_passcode",
            "crates/ratspeak-tauri/src/commands/identity.rs set_identity_passcode",
            "crates/ratspeak-tauri/src/commands/identity.rs switch_identity_session",
            "crates/ratspeak-tauri/src/commands/identity.rs unlock_protected_identity",
            "crates/ratspeak-tauri/src/commands/network.rs enable_network_log",
            "crates/ratspeak-tauri/src/commands/network.rs set_network_log_level",
            "crates/ratspeak-tauri/src/commands/system.rs api_factory_reset",
            "crates/ratspeak-tauri/src/commands/system.rs api_setup_complete",
            "crates/ratspeak-tauri/src/commands/system.rs api_system_shutdown",
            "crates/ratspeak-tauri/src/commands/system.rs apply_foreground_transition",
            "crates/ratspeak-tauri/src/lib.rs init_core",
            "src-tauri/src/lib.rs set_desktop_foreground",
            "src-tauri/src/lib.rs shutdown_core",
        ],
        "a new transition must be deliberate; routine work takes lock_routine"
    );
}

/// An unblock whose runtime stopped before its network lift lifts it through
/// the next runtime of its identity, once that runtime is up.
#[test]
fn a_runtime_lifts_its_identitys_pending_network_unblocks_once_up() {
    let runtime =
        read_source(repo_root().join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime lib");
    let start = rust_function_block(&runtime, "init_rns_lxmf_inner");
    let ready = start
        .find("tracing::info!(\"Startup complete\");")
        .expect("startup completes");
    let lifts = start
        .find("blackhole::apply_pending_network_lifts(")
        .expect("pending network lifts are applied at startup");
    assert!(
        ready < lifts,
        "pending lifts are applied before the runtime is up"
    );
}

/// A poll reads announced names and presence under one identity session and
/// publishes them only while that session is current, under the lifecycle
/// lock: a switch that lands in between, even to an identity that comes up
/// locked, never leaves the previous identity's lists in its window.
#[test]
fn announced_names_and_presence_reach_only_their_session() {
    let runtime =
        read_source(repo_root().join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime lib");
    let poll = rust_function_block(&runtime, "poll_stats_loop");
    for emit in [
        "emit_peers_batch(&state, &rows)",
        "state.emit_to_all(\"contacts_update\"",
    ] {
        let at = poll.find(emit).unwrap_or_else(|| panic!("missing {emit}"));
        let gate = poll[..at]
            .rfind("publish_in_session(&state, poll_generation")
            .unwrap_or_else(|| panic!("{emit} is published outside its session"));
        assert!(
            !poll[gate..at].contains(".await;"),
            "{emit} is published outside its session"
        );
    }
}

/// Every activation starts a new identity session before its shutdown, so
/// nothing begun under the previous one lands in the next; unlock reopens
/// the same session. The Activity reset, the one step that can refuse, comes
/// first, so a refusal starts no session and leaves no runtime running in
/// one it did not begin. The hardware paths need a card to run, so this
/// pins them.
#[test]
fn every_activation_starts_a_new_identity_session() {
    let root = repo_root();
    let read = |path: &str| read_source(root.join(path)).expect(path);
    let identity = read("crates/ratspeak-tauri/src/commands/identity.rs");
    let hardware = read("crates/ratspeak-tauri/src/commands/hardware.rs");
    let system = read("crates/ratspeak-tauri/src/commands/system.rs");
    let runtime = read("crates/ratspeak-runtime/src/lib.rs");
    // A marker, not a name: the import's signature is generic.
    for (source, function, reset) in [
        (
            &hardware,
            "fn hw_activate_and_unlock(",
            "reset_for_hardware_change(",
        ),
        (&hardware, "fn hw_remove(", "reset_for_hardware_change("),
        (
            &system,
            "fn api_setup_complete(",
            "crate::reset_activity_for_shutdown(",
        ),
        (
            &system,
            "fn api_factory_reset(",
            "crate::reset_activity_for_shutdown(",
        ),
        (
            &identity,
            "fn import_identity_after_parse<",
            "crate::reset_activity_for_shutdown(",
        ),
        (
            &identity,
            "fn switch_identity_session_held(",
            "crate::reset_activity_for_shutdown(",
        ),
        (
            &runtime,
            "fn lock_protected_session(",
            "reset_activity_for_shutdown(",
        ),
    ] {
        let body = rust_struct_literal_blocks(source, function)
            .into_iter()
            .next()
            .unwrap_or_else(|| panic!("missing {function}"));
        let reset = body
            .find(reset)
            .unwrap_or_else(|| panic!("{function} resets nothing"));
        let bump = body
            .find("bump_identity_session_generation()")
            .unwrap_or_else(|| panic!("{function} starts no session"));
        let finish = body.find("finish_shutdown(").expect("shutdown");
        assert!(
            reset < bump,
            "{function} starts its session before the reset that can refuse"
        );
        assert!(
            bump < finish,
            "{function} shuts down before its session starts"
        );
        assert!(
            !body.contains("shutdown_rns_lxmf("),
            "{function} has a shutdown that can refuse after its session started"
        );
    }
    assert!(
        !rust_function_block(&identity, "unlock_protected_identity")
            .contains("bump_identity_session_generation")
    );
}

#[test]
fn frontend_console_output_is_silent_by_default() {
    let root = repo_root();
    let mut files = Vec::new();
    collect_files(&root.join("dashboard/static/js"), &mut files);

    for path in files {
        if path.extension().and_then(|e| e.to_str()) != Some("js") {
            continue;
        }
        let source = read_source(&path).expect("frontend source");
        let rel = path.strip_prefix(&root).unwrap_or(&path).display();
        assert!(
            !source.contains("console."),
            "{rel} must route diagnostics through RS.diag"
        );
    }
}

#[test]
fn ble_peer_network_rows_are_identity_deduped() {
    let root = repo_root();
    let health_js = read_source(root.join("dashboard/static/js/health.js")).expect("health js");
    assert!(health_js.contains("function _bleVisiblePeersFromCache()"));
    assert!(health_js.contains("var byIdentity = {};"));
    assert!(health_js.contains("peer.addresses = group.addresses.slice();"));
    assert!(health_js.contains("window._bleVisiblePeersFromCache = _bleVisiblePeersFromCache;"));

    let tauri_events =
        read_source(root.join("dashboard/static/js/tauri_events.js")).expect("tauri events js");
    assert!(tauri_events.contains("return window._bleVisiblePeersFromCache().length;"));
    assert!(tauri_events.contains("function _deriveBlePeerState()"));

    let network_view =
        read_source(root.join("dashboard/static/js/network_view.js")).expect("network view");
    // Disconnecting a peer drops every address it is heard on.
    assert!(network_view.contains("c.peer.addresses.forEach(function(address) { RS.invoke('disconnect_ble_peer', { address: address })"));
}

#[test]
fn ble_peer_requested_state_survives_restart_when_valid() {
    let root = repo_root();
    let tauri_lib =
        read_source(root.join("crates/ratspeak-tauri/src/lib.rs")).expect("tauri lib source");
    assert!(!tauri_lib.contains("Bluetooth Peer is never auto-restored"));
    assert!(tauri_lib.contains("commands::ble::restore_ble_peer_if_requested(init_state).await"));

    let ble_rs =
        read_source(root.join("crates/ratspeak-tauri/src/commands/ble.rs")).expect("ble source");
    assert!(ble_rs.contains("const BLE_PEER_EXPIRES_AT_SETTING"));
    assert!(ble_rs.contains("pub(crate) async fn restore_ble_peer_if_requested"));
    assert!(ble_rs.contains("let _enable_guard = state_arc.ble_peer_enable_lock.lock().await;"));
    assert!(ble_rs.contains("async fn live_ble_peer_interface_id"));
    assert!(ble_rs.contains("Bluetooth Peer already enabled"));
    assert!(ble_rs.contains("let activity_fence = state.activity_request_fence();"));
    assert!(
        ble_rs.contains(
            "spawn_enable_ble_peer_task(state, activity_fence, duration_secs, expires_at);"
        )
    );
    assert!(ble_rs.contains("const BLE_RECENT_DISCONNECTS_V2_SETTING"));
    assert!(ble_rs.contains("ble_recent_disconnect_seed_addresses"));
    assert!(ble_rs.contains("update_ble_recent_disconnect_records"));
    assert!(ble_rs.contains("seed_addresses"));
    assert!(ble_rs.contains("PeerState::Starting"));
    assert!(ble_rs.contains("emit_ble_peer_enabled_status"));
    assert!(ble_rs.contains("emit_logical_ble_peer_status"));

    let state_rs =
        read_source(root.join("crates/ratspeak-runtime/src/state.rs")).expect("state source");
    assert!(state_rs.contains("pub ble_peer_enable_lock: tokio::sync::Mutex<()>"));

    let shared_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/shared.rs"))
        .expect("shared source");
    assert!(shared_rs.contains("current_expires_at == expected_expires_at"));
    assert!(shared_rs.contains("ble_peer_expiry_only_disables_the_exact_requested_generation"));
    assert!(shared_rs.contains("db::set_setting(&p, \"ble_peer_expires_at\", \"0\");"));
    assert!(shared_rs.contains("\"ble_peer_status_changed\""));

    let interfaces_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces source");
    assert!(interfaces_rs.contains("\"state\": peer_state"));
    assert!(interfaces_rs.contains("\"peer_count\": peer_count"));
    assert!(interfaces_rs.contains("fn android_ble_peer_availability_payload"));
    assert!(interfaces_rs.contains("android_ble_peer_availability_json"));
    assert!(interfaces_rs.contains("\"probe_failed\": true"));
    assert!(interfaces_rs.contains("permission_required"));
    assert!(interfaces_rs.contains(
        "#[cfg(all(feature = \"ble\", target_os = \"android\"))]\n    return Ok(android_ble_peer_availability_payload());"
    ));

    let settings_js =
        read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    assert!(settings_js.contains("window._blePeerState = data.state"));
    assert!(settings_js.contains("window._blePeerCount = data.peer_count"));

    let android_availability = read_source(root.join(
        "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakBleAvailability.kt",
    ))
    .expect("android BLE availability source");
    assert!(android_availability.contains("object RatspeakBleAvailability"));
    assert!(android_availability.contains("BLUETOOTH_SCAN"));
    assert!(android_availability.contains("BLUETOOTH_CONNECT"));
    assert!(android_availability.contains("BLUETOOTH_ADVERTISE"));
    assert!(android_availability.contains("bluetoothLeScanner"));
    assert!(android_availability.contains("probe_failed"));
    assert!(android_availability.contains("permission_required"));

    let android_activity = read_source(
        root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt"),
    )
    .expect("android main activity");
    assert!(!android_activity.contains("fun startBlePeerMode"));
    assert!(!android_activity.contains("fun stopBlePeerMode"));
    assert!(!android_activity.contains("fun connectToBlePeer"));
    assert!(!android_activity.contains("fun disconnectBlePeer"));
    assert!(!android_activity.contains("fun scanForBlePeers"));

    let proguard = read_source(root.join("src-tauri/gen/android/app/proguard-rules.pro"))
        .expect("android proguard rules");
    assert!(proguard.contains("-keep class org.ratspeak.android.RatspeakBleAvailability"));
}

#[test]
fn android_ble_gatt_close_targets_captured_connection() {
    let root = repo_root();
    let gatt =
        read_source(root.join(
            "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakBleGatt.kt",
        ))
        .expect("android BLE GATT source");

    assert!(gatt.contains("val gattToClose = gatt"));
    assert!(gatt.contains("val txCharToDisable = txChar"));
    assert!(
        gatt.contains("gattToClose?.setCharacteristicNotification(it, false)"),
        "notification teardown should target the captured GATT handle"
    );
    assert!(gatt.contains("gattToClose?.disconnect()"));
    assert!(gatt.contains("gattToClose?.close()"));
    assert!(
        gatt.contains("if (gatt === gattToClose) {\n                gatt = null\n            }"),
        "delayed close must not clear a newer active GATT handle"
    );
    assert!(
        !gatt.contains("try { gatt?.close() }"),
        "delayed close must not dereference the mutable global GATT handle"
    );
}

#[test]
fn android_name_based_jni_boundary_is_pinned_and_final_artifacts_are_inspected() {
    let root = repo_root();
    let manifest: serde_json::Value = serde_json::from_str(
        &read_source(root.join("scripts/release/android-jni-boundaries.json"))
            .expect("Android JNI boundary manifest"),
    )
    .expect("valid Android JNI boundary manifest");
    let proguard = read_source(root.join("src-tauri/gen/android/app/proguard-rules.pro"))
        .expect("Android R8 rules");
    let classes = manifest["classes"].as_array().expect("boundary classes");

    assert_eq!(manifest["schemaVersion"], 1);
    assert_eq!(classes.len(), 13);
    assert!(
        classes.iter().any(|class| {
            class["name"] == "org.ratspeak.android.RatspeakNotifications"
                && class["methods"].as_array().is_some_and(|methods| {
                    methods.iter().any(|method| method[0] == "nativeInitialize")
                        && methods.iter().any(|method| method[0] == "show")
                })
        }),
        "Application-context notification entry points must survive R8"
    );
    for class in classes {
        let name = class["name"].as_str().expect("boundary class name");
        assert!(
            proguard.contains(&format!("-keep class {name} {{ *; }}")),
            "R8 must preserve name-based JNI class {name}"
        );
        assert!(
            !class["methods"]
                .as_array()
                .expect("boundary methods")
                .is_empty(),
            "final artifact verifier needs methods for {name}"
        );
    }

    let verifier = read_source(root.join("scripts/release/assert-android-jni-boundaries.py"))
        .expect("Android JNI verifier");
    assert!(verifier.contains("def verify_source("));
    assert!(verifier.contains("def verify_archive("));
    assert!(verifier.contains("defined_methods"));

    let ci = read_source(root.join(".github/workflows/ci.yml")).expect("CI workflow");
    assert!(ci.contains("cargo tauri android build --target aarch64 --apk -- --locked"));
    assert!(ci.contains(
        "apk=gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk"
    ));
    assert!(ci.contains(":app:lintArm64Release"));
    assert!(ci.contains("assert-android-jni-boundaries.py archive"));
    assert!(!ci.contains(":app:assembleArm64Release"));
    assert!(!ci.contains(":app:compileArm64DebugKotlin :app:lintArm64Debug"));

    let release = read_source(root.join(".github/workflows/release-android.yml"))
        .expect("Android release workflow");
    assert!(release.contains("Validate Android JNI boundaries in final artifacts"));
    assert!(release.contains("-name '*.apk' -o -name '*.aab'"));
    assert!(release.contains("assert-android-jni-boundaries.py archive"));
}

#[test]
fn frontend_ipc_waits_and_connect_errors_are_visible() {
    let root = repo_root();
    let state_js = read_source(root.join("dashboard/static/js/state.js")).expect("state js");
    assert!(state_js.contains("function _rsWaitForInvoke()"));
    assert!(state_js.contains("err.code = 'ipc_unavailable'"));

    let modals_js = read_source(root.join("dashboard/static/js/modals.js")).expect("modals js");
    assert!(modals_js.contains("function _handleConnectInvokeError"));
    let start = modals_js.find("function submitConnection()").unwrap();
    let end = modals_js.find("function openHostModal").unwrap();
    let submit_connection = &modals_js[start..end];
    assert!(
        !submit_connection.contains("catch(function() {})"),
        "TCP connect submit must not swallow IPC/backend failures"
    );
    for disallowed in [
        "RS.invoke(loraCommand, { args: loraArgs }).catch(function() {})",
        "RS.invoke('enable_ble_peer_interface', { args: { duration: parseInt(duration, 10) } }).catch(function() {})",
        "RS.invoke('disconnect_ble_peer', { address: address }).catch(function() {})",
        "RS.invoke(event, invokeArgs).catch(function() {})",
    ] {
        assert!(
            !modals_js.contains(disallowed),
            "interface actions must not swallow IPC/backend failures"
        );
    }

    // Host setup shows a refusal once, on the dialog, whether or not the save restarts the
    // network; only a dialog that has closed falls back to a toast.
    let host_submit = modals_js
        .split("function submitHostServer() {")
        .nth(1)
        .and_then(|tail| tail.split("\nfunction ").next())
        .expect("host submit");
    assert!(
        host_submit
            .contains("ns.commitRestart({ run: run, done: 'Network restarted', error: refused })")
    );
    assert!(host_submit.contains("if (_hostDialog === dlg) _hostShowError(message);"));
    assert!(host_submit.contains("_hostShowError(err && err.message);"));
    let network_settings_js = read_source(root.join("dashboard/static/js/network_settings.js"))
        .expect("network settings js");
    assert!(network_settings_js.contains(
        "if (typeof opts.error === 'function') opts.error(err);\n                else toast("
    ));
    assert!(
        !host_submit.contains("catch(function() {})"),
        "interface server submit must surface IPC/backend failures"
    );

    let settings_js =
        read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    for disallowed in [
        "RS.invoke('disconnect_ble_rnode', { name: iface.name }).catch(function() {})",
        "RS.invoke('set_transport_mode', { args: { mode: mode, network_type: networkType } }).catch(function() {})",
        "RS.invoke('set_auto_announce', { interval: interval }).catch(function() {})",
        "RS.invoke('trigger_announce').catch(function() {})",
    ] {
        assert!(
            !settings_js.contains(disallowed),
            "settings interface actions must not swallow IPC/backend failures"
        );
    }
    assert!(settings_js.contains("Announce queued"));
    assert!(settings_js.contains("var _announcePending = false;"));
    let pending_guard = settings_js
        .find("_announcePending = true;")
        .expect("shared announce guard is set");
    let announce_ipc = settings_js
        .find("RS.invoke('trigger_announce')")
        .expect("manual announce IPC");
    assert!(
        pending_guard < announce_ipc,
        "manual announce ownership must be claimed before IPC"
    );
    assert!(settings_js.contains("_announcePending = false;"));
    assert!(settings_js.contains("Announce already queued"));
    assert!(settings_js.contains("function handleManualAnnounceResult(data)"));
    assert!(settings_js.contains("RS.invoke('trigger_announce').then(function(data)"));
    assert!(!settings_js.contains("RS.listen('announce_triggered'"));
    assert!(!settings_js.contains("data.error === 'not_sent'"));
    assert!(settings_js.contains("delete networkBtn.dataset.announcePending"));
    assert!(
        settings_js.contains("var ANNOUNCE_COOLDOWN = 5000;"),
        "manual announce cooldown should only prevent rapid repeat taps"
    );

    let health_js = read_source(root.join("dashboard/static/js/health.js")).expect("health js");
    // Network's Announce goes through the same cooldown and shows Announced while it lands.
    let network_view =
        read_source(root.join("dashboard/static/js/network_view.js")).expect("network view");
    assert!(network_view.contains(
        "if (el.disabled || NV.announcing || typeof tryTriggerAnnounce !== 'function' || !tryTriggerAnnounce()) return;"
    ));
    assert!(health_js.contains("function interfaceStatsWithoutAutoPeerDoubleCount"));
    assert!(health_js.contains("AutoInterfacePeer["));

    let propagation_js =
        read_source(root.join("dashboard/static/js/propagation.js")).expect("propagation js");
    let host_announce = propagation_js
        .split("var hostAnnounceBtn")
        .nth(1)
        .and_then(|tail| tail.split("var stampToggle").next())
        .expect("propagation announce control");
    assert!(host_announce.contains("tryTriggerAnnounce()"));
    assert!(!host_announce.contains("RS.invoke('trigger_announce')"));

    let network_view =
        read_source(root.join("dashboard/static/js/network_view.js")).expect("network view");
    assert!(network_view.contains("interfaceStatsTotals(stats.interface_stats.interfaces || [])"));
    assert!(network_view.contains("var word = { bluetooth_off: 'Bluetooth is off', permission_needed: 'Bluetooth permission needed',"));

    let network_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/network.rs"))
        .expect("network command source");
    assert!(network_rs.contains("send_manual_announce_from_origin"));
    let trigger_announce = rust_function_block(&network_rs, "trigger_announce");
    assert!(!trigger_announce.contains("state.lxmf.try_lock()"));
    assert!(!trigger_announce.contains("state.lxmf.lock()"));
    assert!(trigger_announce.contains("any_interface_online_cached"));
    assert!(!trigger_announce.contains("TransportQuery::GetInterfaceStats"));
    assert!(!network_rs.contains("\"announce_triggered\""));
    assert!(!network_rs.contains("\"not_sent\""));
    assert!(!network_rs.contains("Duration::from_millis(450)"));

    let runtime_rs =
        read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime source");
    assert!(runtime_rs.contains("match state.lxmf.try_lock()"));
    assert!(
        runtime_rs
            .contains("const ANNOUNCE_LXMF_BUILD_RETRY_WINDOW: Duration = Duration::from_secs(30)")
    );
    assert!(runtime_rs.contains("ANNOUNCE_LXMF_BUILD_RETRY_INTERVAL"));
    assert!(runtime_rs.contains("leadership.revisions.identity"));
    assert!(runtime_rs.contains("current_identity_session_generation()"));
    assert!(runtime_rs.contains("ANNOUNCE_QUEUE_ADMISSION_WAIT"));
    assert_eq!(
        runtime_rs
            .matches("state.interface_stats_payload(&s)")
            .count(),
        2,
        "eager and polling stats must share the canonical row projection"
    );
    let submit = rust_function_block(&runtime_rs, "submit_announce_intent");
    assert!(submit.contains("tokio::spawn(async move"));
    assert!(submit.contains("run_announce_lifecycle("));
    let lifecycle = rust_function_block(&runtime_rs, "run_announce_lifecycle");
    assert!(
        lifecycle.contains(
            "let success = matches!(report.disposition, AnnounceSendDisposition::Queued)"
        )
    );
    let burst = rust_function_block(&runtime_rs, "execute_announce_burst");
    let packet_build = burst
        .find("try_build_presence_announce_packets")
        .expect("cooperative LXMF packet build");
    let transport_capture = burst
        .find("mgr.handle.transport_tx.clone()")
        .expect("post-build current transport capture");
    assert!(packet_build < transport_capture);
    assert!(burst.contains("state.is_current_activity_origin_fence(activity_origin)"));
    // Sending is routine work: it excludes transitions and invalidates
    // nothing. Only the admission span holds the lock; dispatch waits outside.
    let admission = rust_struct_literal_blocks(&runtime_rs, "async fn admit_in_lifecycle<")
        .into_iter()
        .next()
        .expect("lifecycle admission span");
    assert!(admission.contains("state.identity_switch_lock.lock_routine().await"));
    assert!(admission.contains("state.is_current_activity_origin_fence(activity_origin)"));
    assert_eq!(admission.matches(".await").count(), 2);
    assert!(burst.contains("admit_in_lifecycle(state, activity_origin, ||"));
    assert!(!burst.contains("identity_switch_lock"));
    assert!(!burst.contains("is_current_activity_request_fence_after_identity_lock"));
    assert!(burst.contains("any_interface_online_cached(state)"));
    assert!(!burst.contains("report.disposition = AnnounceSendDisposition::AlreadyQueued"));
    assert!(!runtime_rs.contains("announce waited on lxmf manager lock"));
}

/// A destination restored without its announce's facts carries a zero hop
/// count and name hash as placeholders: no consumer reads them as facts.
#[test]
fn restored_announce_placeholders_are_never_read_as_hops_or_aspects() {
    let root = repo_root();
    let source =
        |file: &str| read_source(root.join("crates/ratspeak-runtime/src").join(file)).unwrap();
    let runtime = source("lib.rs");
    let channels = source("channels.rs");
    let voice = source("voice.rs");
    let update = source("rsnode/update.rs");

    assert!(!runtime.contains("\"hops\": a.hops"));
    assert!(!runtime.contains("hops: a.hops"));
    assert!(runtime.contains("a.facts_known && announce_is_newer(&self.timestamps"));
    assert!(runtime.contains("restored_announces.touches_peer(&applied_announces, a)"));
    assert!(runtime.contains("transport_observation::announce_name_hash("));
    assert!(!channels.contains("entry.name_hash == aspect_hash"));
    assert!(!channels.contains("hops: entry.hops"));
    assert!(!channels.contains("announce.hops"));
    assert!(channels.contains("transport_observation::path_hops(&transport_tx, destination_hash)"));
    assert!(!voice.contains("announce.hops == 0"));
    assert!(voice.contains("transport_observation::announce_hops(&announce) == Some(0)"));
    assert!(!update.contains("recalled.hops"));
    assert!(update.contains("transport_observation::path_hops(&transport_tx, self.destination)"));
}

#[test]
fn lxmf_persistence_and_announce_dispatch_do_not_conflate_ownership_boundaries() {
    let root = repo_root();
    let runtime = read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).unwrap();
    let prune = read_source(root.join("crates/ratspeak-runtime/src/identity_prune.rs")).unwrap();
    let persistence =
        read_source(root.join("crates/ratspeak-runtime/src/lxmf_persistence.rs")).unwrap();
    let handlers =
        read_source(root.join("crates/ratspeak-runtime/src/announce_handlers.rs")).unwrap();
    let lxmf = read_source(root.join("crates/ratspeak-runtime/src/lxmf.rs")).unwrap();
    let catalog =
        read_source(root.join("crates/ratspeak-runtime/src/activity/catalog.rs")).unwrap();

    assert!(!runtime.contains("mgr.save_crypto_state()"));
    assert!(!prune.contains("mgr.save_crypto_state()"));
    assert!(!handlers.contains("mgr.save_router_state()"));
    assert!(prune.contains("manager.known_identities_snapshot()"));
    assert!(prune.contains("delete_prunable_identity_activity_after("));
    assert!(prune.contains("snapshot.persist()"));
    assert!(prune.contains("identity_prune_rollback"));
    assert!(persistence.contains("manager.checkpoint_snapshot()"));
    assert!(persistence.contains("run_blocking(reason, 2"));
    assert!(persistence.contains("blocked_checkpoint_io_never_holds_live_lxmf_manager"));
    assert!(persistence.contains("failed_identity_delta_remains_dirty_for_retry"));
    // Reticulum alone keeps received ratchets: no file, map, or sweep of them here.
    assert!(!persistence.contains("dirty_received_ratchets"));
    assert!(!persistence.contains("delete_expired_received_ratchets"));
    assert!(!lxmf.contains("ReceivedRatchet"));
    assert!(!lxmf.contains("received_ratchets_dir"));
    assert!(lxmf.contains("pub fn remove_earlier_received_ratchets("));
    assert!(!lxmf.contains("hand_received_ratchets_to_reticulum"));
    assert!(runtime.contains("refresh_outbound_ratchets(&tick_state).await"));
    assert!(runtime.contains("TransportMessage::SendPacket"));
    assert!(runtime.contains("OutboundDispatchResult::Sent"));
    assert!(runtime.contains("announce accepted by Reticulum interface layer"));
    assert!(catalog.contains("kinds::RNS_ANNOUNCE_QUEUED"));
    assert!(catalog.contains("ActivityOutcome::Success"));
}

#[test]
fn interface_add_flows_cannot_be_misclassified_as_edits() {
    let root = repo_root();
    let network_view =
        read_source(root.join("dashboard/static/js/network_view.js")).expect("network view");
    assert!(network_view.contains(
        "case 'own': if (typeof openConnectModal === 'function') openConnectModal(); return;"
    ));

    let modals_js = read_source(root.join("dashboard/static/js/modals.js")).expect("modals js");
    assert!(modals_js.contains("function _normaliseConnectEditContext(editContext)"));
    assert!(modals_js.contains("function _normaliseHostEditContext(editContext, ifaceType)"));
    // Kit dialogs carry their own titles; the old sheet title icons are gone.
    assert!(!modals_js.contains("var INTERFACE_SHEET_ICONS = {"));
    // An add opens with no edit context; only a valid one makes it an edit.
    assert!(modals_js.contains("_connectEditContext = _normaliseConnectEditContext(editContext);"));
    assert!(modals_js.contains("title: isEdit ? 'Edit server' : 'Add your own server',"));
    assert!(modals_js.contains("title: editIface ? 'Edit radio' : 'Set up a radio',"));
    assert!(modals_js.contains("title: isEdit ? 'Edit host' : 'Host a server',"));
    assert!(
        modals_js.contains("var editContext = _normaliseConnectEditContext(_connectEditContext);")
    );
    assert!(
        modals_js.contains(
            "_openHostDialog('tcp', _normaliseHostEditContext(editContext, 'tcp_server'));"
        )
    );
    assert!(modals_js.contains(
        "_openHostDialog('backbone', _normaliseHostEditContext(editContext, 'backbone_server'));"
    ));
    assert!(modals_js.contains(
        "var editContext = _normaliseHostEditContext(_hostEditContext, backbone ? 'backbone_server' : 'tcp_server');"
    ));
    // Joining a public server never reuses the dialog, so it can't inherit an edit.
    let join = modals_js
        .split("function connectPublicServer(server) {")
        .nth(1)
        .and_then(|tail| tail.split("\nfunction ").next())
        .expect("public join");
    assert!(join.contains("RS.invoke('add_tcp_connection'"));
    assert!(!join.contains("_connectEditContext"));

    assert!(!modals_js.contains("_connectEditContext.oldName"));
    assert!(!modals_js.contains("_hostEditContext.oldName"));
}

#[test]
fn public_servers_are_curated_and_joined_from_the_network_screen() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("index html");
    // Joining happens on the Network screen; Add your own server has no public list or tabs.
    assert!(!index.contains("id=\"connect-modal\""));
    assert!(!index.contains("public-server-list"));

    let modals_js = read_source(root.join("dashboard/static/js/modals.js")).expect("modals js");
    for expected in [
        "Ruby",
        "1.ratspeak.org",
        "4141",
        "Emerald",
        "2.ratspeak.org",
        "rns.ratspeak.org",
        "4242",
        "Diamond",
        "3.ratspeak.org",
        "4343",
    ] {
        assert!(
            modals_js.contains(expected),
            "missing public TCP server token {expected}"
        );
    }
    assert!(modals_js.contains("function _publicServerMatchesEndpoint(server, host, port)"));
    assert!(modals_js.contains("aliases: [{ host: 'rns.ratspeak.org', port: 4242 }]"));
    assert_eq!(modals_js.matches("group: 'official'").count(), 3);
    assert!(!modals_js.contains("Connect to Network"));
    assert!(!modals_js.contains("function renderPublicTcpServers"));
    // A public server always joins as a TCP client, which Backbone servers accept too.
    assert!(modals_js.contains("args: { host: server.host, port: server.port, name: server.name, ifac_enabled: false, ifac_network_name: '', ifac_passphrase: '' }"));

    // A public server is one however it is saved: the Network screen matches a
    // Backbone client too, and every way to connect one holds the limit.
    assert!(modals_js.contains("['tcp_client', 'backbone_client'].forEach(function(ifaceType) {"));
    assert!(modals_js.contains("iface_type: match.ifaceType || 'tcp_client'"));
    let interfaces_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    for command in [
        "add_tcp_connection",
        "update_tcp_connection",
        "add_backbone_connection",
        "update_backbone_connection",
        "resume_interface",
    ] {
        assert!(
            rust_function_block(&interfaces_rs, command)
                .contains("enforce_public_tcp_transport_connect_limit("),
            "{command} must hold the public server limit"
        );
    }
    assert!(
        rust_function_block(&interfaces_rs, "resume_interface")
            .contains(r#"if group == "tcp_client" || group == "backbone_client" {"#)
    );

    // The marks on the Network screen take each server's tone.
    let network_css = read_source(root.join("dashboard/static/css/10-network-settings.css"))
        .expect("network css");
    for tone in ["ruby", "emerald", "diamond"] {
        assert!(network_css.contains(&format!(".public-server-card--{tone} {{")));
    }
    assert!(!network_css.contains(".public-server-card {"));

    // Community servers: listed under Unofficial, with no tag and no favourite.
    for (id, name, host, port, place) in [
        (
            "apollo-rns",
            "Apollo RNS",
            "rns.not-a-number.io",
            4242,
            "Belgium",
        ),
        ("beleth", "Beleth", "rns.beleth.net", 4242, ""),
        (
            "michmesh",
            "MichMesh",
            "rns.michmesh.net",
            7822,
            "Michigan, US",
        ),
        (
            "one-big-network",
            "One-Big-Network",
            "rns.one-big.network",
            4242,
            "Germany",
        ),
        ("rmap", "RMAP", "rmap.world", 4242, "Italy"),
        (
            "swiss-rns",
            "Swiss RNS",
            "swiss-rns.cl0ud.ch",
            4242,
            "Switzerland",
        ),
        (
            "utn-oregon",
            "UTN Oregon",
            "rns.utn.lol",
            4965,
            "Oregon, US",
        ),
        (
            "washmesh",
            "Washmesh",
            "reticulum.washmesh.net",
            7242,
            "Washington, US",
        ),
    ] {
        let place = if place.is_empty() {
            String::new()
        } else {
            format!(", place: '{place}'")
        };
        let entry = format!(
            "{{ id: '{id}', group: 'community', name: '{name}', host: '{host}', port: {port}{place} }},"
        );
        assert!(
            modals_js.contains(&entry),
            "missing community server {entry}"
        );
    }
    assert_eq!(modals_js.matches("group: 'community'").count(), 8);
    assert!(!modals_js.contains("UNOFFICIAL"));
    assert!(!network_css.contains(".public-server-card--beleth"));
    assert!(!network_css.contains(".public-server-card--rmap"));

    // The transport limits count the same servers, from one list in the
    // runtime that the commands and the startup check both read.
    let runtime_rs =
        read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime lib");
    assert_eq!(runtime_rs.matches("TCP_ENDPOINTS: &[").count(), 1);
    assert!(!interfaces_rs.contains("TCP_ENDPOINTS: &["));
    assert!(runtime_rs.contains(
        r#"const PUBLIC_TCP_CLIENT_GROUPS: [&str; 2] = ["tcp_client", "backbone_client"];"#
    ));
    for endpoint in [
        "(\"1.ratspeak.org\", 4141, \"ratspeak-ruby\")",
        "(\"2.ratspeak.org\", 4242, \"ratspeak-emerald\")",
        "(\"rns.ratspeak.org\", 4242, \"ratspeak-emerald\")",
        "(\"3.ratspeak.org\", 4343, \"ratspeak-diamond\")",
        "(\"rns.not-a-number.io\", 4242, \"apollo-rns\")",
        "(\"rns.beleth.net\", 4242, \"beleth\")",
        "(\"rns.michmesh.net\", 7822, \"michmesh\")",
        "(\"rns.one-big.network\", 4242, \"one-big-network\")",
        "(\"rmap.world\", 4242, \"rmap\")",
        "(\"swiss-rns.cl0ud.ch\", 4242, \"swiss-rns\")",
        "(\"rns.utn.lol\", 4965, \"utn-oregon\")",
        "(\"reticulum.washmesh.net\", 7242, \"washmesh\")",
    ] {
        assert!(
            runtime_rs.contains(endpoint),
            "the transport limit misses {endpoint}"
        );
    }
    let public_servers_test =
        read_source(root.join("scripts/dashboard/test_connect_public_servers.js"))
            .expect("connect public servers test");
    assert!(public_servers_test.contains("connect public servers tests passed"));
}

#[test]
fn ifac_is_available_ungated_on_client_and_server_sheets() {
    let root = repo_root();
    let modals_js = read_source(root.join("dashboard/static/js/modals.js")).expect("modals js");
    // One switch, "Network name and passphrase", on Add your own server and Host setup alike;
    // only the size override is developer-only.
    assert_eq!(
        modals_js.matches("'Network name and passphrase'").count(),
        2
    );
    assert!(
        modals_js.contains("_ifacFieldsHtml('connect', iface, ifac, 'From the server’s operator')")
    );
    assert!(modals_js.contains(
        "_ifacFieldsHtml('host', iface, _hostForm.ifac, 'Devices enter this to connect', true)"
    ));
    assert!(
        modals_js
            .contains("attrs: ' data-netdlg-dev' + (_developerModeEnabled() ? '' : ' hidden')")
    );
    assert!(modals_js.contains("document.querySelectorAll('.netdlg [data-netdlg-dev]')"));
    assert!(!modals_js.contains("Use IFAC"));
    // Use Backbone is a desktop switch on Add your own server, not a developer-mode one.
    assert!(modals_js.contains(
        "_netdlgSwitch('connect-backbone', 'Use Backbone', 'Experimental. Faster for always-on servers.', isBackboneEdit, { disabled: isEdit })"
    ));
    assert!(modals_js.contains("return !!window.__RATSPEAK_DESKTOP__;"));
    assert!(modals_js.contains("function _ifacSyncFields(prefix)"));
    assert!(modals_js.contains("args.ifac_enabled = v.ifac_enabled;"));
    assert!(modals_js.contains("args.ifac_network_name = v.ifac_network_name;"));
    assert!(modals_js.contains("args.ifac_passphrase = v.ifac_passphrase;"));
    assert!(modals_js.contains("'Add a network name or passphrase.'"));
    assert!(modals_js.contains("if (!_ifacGuardEmpty('connect')) return;"));
    assert!(modals_js.contains("if (!_ifacGuardEmpty('host')) return;"));
    assert!(modals_js.contains("RS.invoke(command, { args: _ifacApplyArgs('connect', args) })"));
    assert!(modals_js.contains("var args = _ifacApplyArgs('host', {"));
    // A public join sends no network name or passphrase.
    assert!(modals_js.contains("ifac_enabled: false, ifac_network_name: '', ifac_passphrase: ''"));

    let interfaces_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    assert!(interfaces_rs.contains("struct InterfaceIfacCommandFields"));
    assert!(interfaces_rs.contains("ifac_enabled: Option<bool>"));
    assert!(interfaces_rs.contains("ifac_size: Option<usize>"));
    assert!(interfaces_rs.contains("ifac_settings_from_args(&args.ifac, None)"));
    assert!(interfaces_rs.contains("ifac_settings_from_args(&args.ifac, Some(&old_ifac))"));
    assert!(interfaces_rs.contains("ifac_settings_from_args(&args.ifac, Some(&existing_ifac))"));
    assert!(interfaces_rs.contains("spawn_tcp_client_runtime_with_ifac"));
    assert!(interfaces_rs.contains("spawn_backbone_client_runtime_with_ifac"));
    assert!(interfaces_rs.contains("spawn_tcp_server_runtime_with_ifac"));
    assert!(interfaces_rs.contains("spawn_backbone_server_runtime_with_ifac"));

    let rns_config =
        read_source(root.join("crates/ratspeak-runtime/src/rns_config.rs")).expect("rns config");
    assert!(rns_config.contains("pub struct InterfaceIfacArgs"));
    let config_dir = tempfile::tempdir().expect("config directory");
    fs::write(config_dir.path().join("config"), "[interfaces]\n").expect("base config");
    assert!(ratspeak_runtime::rns_config::add_tcp_client_with_ifac(
        config_dir.path(),
        "Private TCP",
        "private.example",
        4242,
        ratspeak_runtime::rns_config::InterfaceIfacArgs {
            network_name: Some("private network"),
            passphrase: Some("test passphrase"),
            ifac_size: Some(8),
        },
    ));
    let config = ratspeak_runtime::rns_config::read_config(config_dir.path()).expect("IFAC config");
    assert!(config.contains("    network_name = private network\n"));
    assert!(config.contains("    passphrase = test passphrase\n"));
    assert!(config.contains("    ifac_size = 64\n    ifac_size_unit = bits\n"));
    assert!(rns_config.contains("add_tcp_client_with_ifac"));
    assert!(rns_config.contains("update_tcp_client_with_ifac"));
    assert!(rns_config.contains("add_tcp_server_with_ifac"));
    assert!(rns_config.contains("update_tcp_server_with_ifac"));
    assert!(rns_config.contains("add_backbone_server_with_ifac"));
    assert!(rns_config.contains("update_backbone_server_with_ifac"));
}

#[test]
fn developer_mode_persists_in_sqlite_not_only_localstorage() {
    let root = repo_root();
    let settings_js =
        read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    assert!(settings_js.contains("RS.invoke('set_developer_mode'"));
    assert!(settings_js.contains("function adoptDeveloperModeFromBackend(enabled)"));
    assert!(settings_js.contains("adoptDeveloperModeFromBackend(data.developer_mode)"));

    let interfaces_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    assert!(interfaces_rs.contains("pub async fn set_developer_mode"));
    assert!(interfaces_rs.contains("\"developer_mode_enabled\""));
    assert!(interfaces_rs.contains("\"developer_mode\": developer_mode"));

    let tauri_lib = read_source(root.join("src-tauri/src/lib.rs")).expect("src-tauri lib");
    assert!(tauri_lib.contains("ratspeak_tauri::commands::interfaces::set_developer_mode"));
}

#[test]
fn channel_hosting_is_an_explicit_durable_settings_capability() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    let settings_js =
        read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    let nav_js = read_source(root.join("dashboard/static/js/nav.js")).expect("navigation js");
    let hub_ui =
        read_source(root.join("dashboard/static/js/channel_hub.js")).expect("channel hub frontend");
    let channels_css =
        read_source(root.join("dashboard/static/css/09-channels.css")).expect("channels css");
    let commands = read_source(root.join("crates/ratspeak-tauri/src/commands/channel_hub.rs"))
        .expect("channel hub commands");
    let interfaces = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    let runtime_hub = read_source(root.join("crates/ratspeak-runtime/src/channel_hub.rs"))
        .expect("channel hub runtime");
    let runtime =
        read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime lifecycle");
    let tauri_lib = read_source(root.join("src-tauri/src/lib.rs")).expect("src-tauri lib");

    // Channel hosting is one switch in Settings › General.
    let general_panel = index
        .split(r#"id="panel-settings-general""#)
        .nth(1)
        .and_then(|tail| tail.split(r#"id="panel-settings-appearance""#).next())
        .expect("General settings panel");
    assert!(!index.contains(r#"id="panel-settings-channels""#));
    assert!(index.contains(r#"<html lang="en" data-channel-hosting="off">"#));
    assert!(general_panel.contains(r#"id="settings-channel-hosting-desc" aria-live="polite""#));
    assert!(general_panel.contains(
        r#"<input type="checkbox" role="switch" id="settings-channel-hosting-toggle" aria-labelledby="settings-channel-hosting-label""#
    ));
    assert!(!general_panel.contains(r#"id="settings-channel-hosting-toggle" aria-labelledby="settings-channel-hosting-label" aria-describedby="settings-channel-hosting-desc" checked"#));

    assert!(settings_js.contains("function initChannelHostingToggle()"));
    assert!(settings_js.contains("RS.invoke('set_channel_hosting_enabled'"));
    assert!(settings_js.contains("adoptChannelHostingFromBackend(data.channel_hosting_enabled)"));
    assert!(settings_js.contains("var _settingsChannelHostingRequested = null;"));
    assert!(settings_js.contains("Stopping your hub…"));
    assert!(settings_js.contains("document.documentElement.dataset.channelHosting"));
    assert!(settings_js.contains("channelHubRenderHome(channelHubOverview)"));
    let settings_lifecycle = nav_js
        .split("settings: function()")
        .nth(1)
        .and_then(|tail| tail.split("identity: function()").next())
        .expect("Settings view lifecycle");
    assert!(settings_lifecycle.contains("initChannelHostingToggle()"));
    assert!(channels_css.contains(r#"html[data-channel-hosting="off"] .channel-owned-hub"#));
    let hosting_toggle = settings_js
        .split("function setChannelHostingEnabled(enabled)")
        .nth(1)
        .and_then(|tail| tail.split("function initChannelHostingToggle").next())
        .expect("channel hosting toggle");
    assert!(!hosting_toggle.contains("_settingsChannelHostingEnabled = !!enabled;"));
    assert!(hosting_toggle.contains("RS.invoke('api_channel_hub')"));
    assert!(!settings_js.contains("ratspeak-channel-hosting"));
    assert!(hub_ui.contains("overview.supported && _channelHubHostingEnabled(overview)"));
    assert!(hub_ui.contains(
        "return !!(overview && overview.supported && _channelHubHostingEnabled(overview));"
    ));

    assert!(commands.contains("pub async fn set_channel_hosting_enabled"));
    assert!(commands.contains("CHANNEL_HOSTING_ENABLED_KEY"));
    assert!(commands.contains("CHANNEL_HOSTING_PREFERENCE_VERSION_KEY"));
    assert!(commands.contains("settings.enabled = false;"));
    assert!(commands.contains("hub.shutdown().await"));
    let preference_command = commands
        .split("pub async fn set_channel_hosting_enabled")
        .nth(1)
        .and_then(|tail| tail.split("#[tauri::command]").next())
        .expect("channel hosting preference command");
    let teardown = preference_command
        .find("shutdown_channel_hub(&state).await?")
        .expect("preference Off waits for hub teardown");
    let persist = preference_command
        .find("crate::db::try_set_settings")
        .expect("preference persistence");
    assert!(teardown < persist);
    assert!(commands.contains("ensure_hosting_enabled(&state"));
    assert!(interfaces.contains(r#""channel_hosting_enabled": channel_hosting_enabled"#));
    assert!(
        runtime_hub
            .contains("pub const CHANNEL_HOSTING_ENABLED_KEY: &str = \"channel_hosting_enabled\";")
    );
    assert!(runtime_hub.contains("pub const CHANNEL_HOSTING_PREFERENCE_VERSION_KEY: &str ="));
    assert!(runtime_hub.contains("channel_hub_enabled\".to_string(), \"0\".to_string()"));
    assert!(!runtime_hub.contains("legacy_hub_enabled"));
    assert!(runtime.contains("channel_hub::channel_hosting_enabled("));
    assert!(runtime.contains("reason = \"hosting_disabled\""));
    assert!(
        tauri_lib.contains("ratspeak_tauri::commands::channel_hub::set_channel_hosting_enabled")
    );
}

#[test]
fn interface_pause_resume_is_config_backed_and_visible() {
    let root = repo_root();

    let health_js = read_source(root.join("dashboard/static/js/health.js")).expect("health js");
    assert!(health_js.contains("pause_interface"));
    assert!(health_js.contains("resume_interface"));
    let network_view =
        read_source(root.join("dashboard/static/js/network_view.js")).expect("network view");
    assert!(network_view.contains("{ label: 'Resume', icon: 'play', op: 'resume' } : { label: 'Pause', icon: 'pause', op: 'pause' }"));
    assert!(network_view.contains("if (c.status === 'paused') return 'Paused';"));
    assert!(network_view.contains("health: au && au.interface === name ? 'Multicast unavailable' : a.mobileHealth ? a.mobileHealth.label : (a.waitingForDevice ? 'Waiting for USB' : trouble)"));
    // A connection still trying says why its last attempt failed.
    assert!(network_view.contains("connectTroubleText(live)"));
    assert!(health_js.contains("function _configuredInterfaceFallback"));
    assert!(health_js.contains("var fallback = _configuredInterfaceFallback"));
    assert!(health_js.contains("Waiting for USB"));
    assert!(health_js.contains("connecting: fallback.connecting"));
    assert!(!health_js.contains("waitingForAndroidUsb"));
    assert!(!health_js.contains("Display Name"));
    assert!(!health_js.contains("dangerDivider"));

    let modals_js = read_source(root.join("dashboard/static/js/modals.js")).expect("modals js");
    assert!(modals_js.contains("name: name || (host + ':' + port)"));
    assert!(!modals_js.contains("'TCP to ' + host + ':' + port"));

    let interfaces_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    assert!(interfaces_rs.contains("pub async fn pause_interface"));
    assert!(interfaces_rs.contains("pub async fn resume_interface"));
    assert!(interfaces_rs.contains("set_exact_interface_enabled(&config_dir, &name, false)"));
    assert!(interfaces_rs.contains("set_exact_interface_enabled(&config_dir, &name, true)"));
    assert!(
        interfaces_rs
            .matches("begin_interface_lifecycle_operation([&name])")
            .count()
            >= 2
    );
    assert!(interfaces_rs.contains("is_current_interface_lifecycle_operation(lease)"));
    assert!(interfaces_rs.contains("outcome.interface_id"));
    assert!(interfaces_rs.contains("teardown_live_interface_by_name(&st, &iface_name"));
    assert!(interfaces_rs.contains("resolve_android_usb_runtime_selector"));
    assert!(interfaces_rs.contains("preflight_android_usb_selector_for_interface"));
    assert!(interfaces_rs.contains("iface_type.as_deref(),\n        &name,"));
    assert!(interfaces_rs.contains("request_android_usb_permission"));
    assert!(!interfaces_rs.contains("format!(\"TCP to {}:{}\""));

    let rns_config_rs =
        read_source(root.join("crates/ratspeak-runtime/src/rns_config.rs")).expect("rns config");
    assert!(rns_config_rs.contains("pub fn set_interface_enabled"));
    assert!(rns_config_rs.contains("key == \"enabled\" || key == \"interface_enabled\""));

    let app_shell = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri lib");
    assert!(app_shell.contains("ratspeak_tauri::commands::interfaces::pause_interface"));
    assert!(app_shell.contains("ratspeak_tauri::commands::interfaces::resume_interface"));
}

#[test]
fn failed_lora_reconnects_keep_persisted_interface_config() {
    let root = repo_root();

    let interfaces_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    // Resume/update rollback is backend-owned and revision-guarded; only a
    // versioned marker installed by a fresh add may delete that add.
    assert!(
        interfaces_rs
            .contains("find_config_interface_with_group(&config_dir, None, &name).is_none()")
    );
    assert!(interfaces_rs.contains("mark_lora_add_freshness(&config_dir, &name, fresh_add)"));
    // Desktop pairing-timeout rollback consumes only the exact versioned
    // marker installed by its own config transaction.
    assert!(interfaces_rs.contains("if let Some(marker) = fresh_marker"));
    assert!(interfaces_rs.contains("rollback_fresh_lora_add_marker"));
    assert!(interfaces_rs.contains("clear_fresh_lora_add_marker"));
    // Failed resume flips the entry back to paused instead of deleting it or
    // leaving a dead enabled config.
    assert!(interfaces_rs.contains("set_interface_enabled_if_revision"));
    assert!(interfaces_rs.contains("InterfaceBlockCasOutcome::Applied"));
    assert!(interfaces_rs.contains("newer settings were left untouched"));

    let shared_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/shared.rs"))
        .expect("shared commands");
    assert!(shared_rs.contains("pub(crate) fn mark_lora_add_freshness"));
    assert!(shared_rs.contains("pub(crate) fn take_fresh_lora_add"));
    assert!(shared_rs.contains("type FreshLoraAddKey = (PathBuf, String)"));
    assert!(shared_rs.contains("struct FreshLoraAddEntry"));
    assert!(shared_rs.contains("entry.marker == expected_marker"));
    assert!(shared_rs.contains("const FRESH_LORA_ADD_TTL"));
    assert!(shared_rs.contains("const MAX_FRESH_LORA_ADDS"));

    let ble_rs =
        read_source(root.join("crates/ratspeak-tauri/src/commands/ble.rs")).expect("ble commands");
    assert!(ble_rs.contains("rollback_ble_rnode_context"));
    assert!(ble_rs.contains("clear_ble_rnode_rollback_context"));

    // Native failure cleanup is exact-token backend work; the frontend never
    // chains a delayed cancellation command. User cancellation still reaches
    // edit reconnects, whose config transaction clears any old marker.
    let events_js =
        read_source(root.join("dashboard/static/js/tauri_events.js")).expect("tauri events js");
    assert!(!events_js.contains("cancel_ble_connect"));
    assert!(!events_js.contains("rollbackOnly"));
    let modals_js = read_source(root.join("dashboard/static/js/modals.js")).expect("modals js");
    assert!(
        modals_js
            .contains("RS.invoke('cancel_ble_connect', { name: bleName }).catch(function() {});")
    );
    assert!(!modals_js.contains(
        "if (!isEdit) RS.invoke('cancel_ble_connect', { name: bleName }).catch(function() {});"
    ));
}

#[test]
fn rnode_radio_catalog_has_single_runtime_source() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("index html");
    let modals_js = read_source(root.join("dashboard/static/js/modals.js")).expect("modals js");
    let tauri_events_js =
        read_source(root.join("dashboard/static/js/tauri_events.js")).expect("tauri events js");
    let core_radio =
        read_source(root.join("crates/ratspeak-core/src/radio.rs")).expect("radio source");
    let rns_config_rs =
        read_source(root.join("crates/ratspeak-runtime/src/rns_config.rs")).expect("rns config");
    let interfaces_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces source");
    let ble_rs =
        read_source(root.join("crates/ratspeak-tauri/src/commands/ble.rs")).expect("ble source");
    let rns_runtime_rs =
        read_source(root.join("../rsReticulum/crates/rns-runtime/src/reticulum.rs"))
            .expect("rns runtime source");

    assert!(core_radio.contains("pub const RNODE_PRESETS"));
    assert!(core_radio.contains("pub const RNODE_REGIONS"));
    assert!(core_radio.contains("uhf_433"));
    assert!(modals_js.contains("RS.invoke('api_rnode_presets')"));
    assert!(modals_js.contains("function _rnodeParseFrequencyHz"));
    assert!(modals_js.contains("function _rnodeFormatScaledValue"));
    assert!(modals_js.contains("return _rnodeFormatScaledValue(freq, 1000000, 6, 3);"));
    assert!(modals_js.contains("return _rnodeFormatScaledValue(bw, 1000, 3, 0);"));
    assert!(modals_js.contains("var RNODE_TCP_DEFAULT_PORT = 7633;"));
    assert!(modals_js.contains("function _normaliseRnodeTcpEndpoint(raw)"));
    assert!(modals_js.contains("if (_rnodeIsTcpPort(port)) return 'tcp';"));
    assert!(modals_js.contains("types.push(['tcp', 'Wi-Fi']);"));
    assert!(modals_js.contains("function _rnodeNormaliseInterfaceMode(mode)"));
    assert!(modals_js.contains("var _RNODE_NEW_INTERFACE_MODE = 'roaming';"));
    assert!(modals_js.contains("var _RNODE_LEGACY_INTERFACE_MODE = 'full';"));
    assert!(modals_js.contains("if (!editIface) return _RNODE_NEW_INTERFACE_MODE;"));
    assert!(modals_js.contains("mode: _rnodeReadInterfaceMode()"));
    assert!(modals_js.contains("window.ratspeakDeveloperModeEnabled()"));
    assert!(modals_js.contains("className: 'netdlg netdlg-local',"));
    assert!(
        modals_js.contains("loraArgs.frequency = radioSettings.frequency")
            || modals_js.contains("frequency: radioSettings.frequency")
    );
    assert!(modals_js.contains("loraArgs.custom_params = true"));
    // Set up a radio is a kit dialog built in modals.js; the radio settings are kit text
    // fields with an inputmode, never type="number" (WebKitGTK spin buttons, #85).
    assert!(!index.contains(r#"id="rnode-modal""#));
    assert!(modals_js.contains("_netdlgTextField('rnode-frequency', 'Frequency', { placeholder: '915.000', mode: 'decimal', unit: 'MHz' })"));
    assert!(modals_js.contains("_netdlgTextField('rnode-spreading-factor', 'Spreading factor', { placeholder: '9', mode: 'numeric', max: 2 })"));
    assert!(modals_js.contains("_netdlgTextField('rnode-airtime-short', 'Airtime limit, short term', { placeholder: 'No limit', mode: 'decimal', unit: '%' })"));
    assert!(!modals_js.contains("type=\"number\""));
    assert!(modals_js.contains("_netdlgDisclosure('rnode-advanced', 'Advanced radio settings'"));
    assert!(modals_js.contains("_netdlgTextField('rnode-tcp-endpoint', 'Radio address'"));
    assert!(modals_js.contains(
        "' id=\"rnode-mode-field\" data-netdlg-dev' + (_developerModeEnabled() ? '' : ' hidden')"
    ));
    for choice in [
        "{ key: 'full', label: 'Full' }",
        "{ key: 'gateway', label: 'Gateway' }",
        "{ key: 'access_point', label: 'Access point (AP)' }",
        "{ key: 'boundary', label: 'Boundary' }",
        "{ key: 'roaming', label: 'Roaming (recommended)' }",
    ] {
        assert!(
            modals_js.contains(choice),
            "missing interface mode {choice}"
        );
    }
    assert!(modals_js.contains("Best for mobile radios."));
    // Adding a USB radio no longer replaces a Bluetooth one (#84), so the dialog warns of no handoff.
    assert!(!modals_js.contains("Connecting will disconnect your active"));
    assert!(
        rns_config_rs.contains(r#"pub const RNODE_NEW_INTERFACE_DEFAULT_MODE: &str = "roaming";"#)
    );
    assert!(
        rns_config_rs.contains(r#"pub const RETICULUM_DEFAULT_INTERFACE_MODE: &str = "full";"#)
    );
    assert!(rns_config_rs.contains(
        r#"pub const RNODE_INTERFACE_MODES: &[&str] =
    &["full", "gateway", "access_point", "boundary", "roaming"];"#
    ));
    assert!(rns_config_rs.contains("pub fn normalize_rnode_interface_mode"));
    assert!(rns_config_rs.contains("\"gateway\" | \"gw\" => Some(\"gateway\")"));
    assert!(
        rns_config_rs.contains("\"access_point\" | \"accesspoint\" | \"access point\" | \"ap\"")
    );
    assert!(rns_config_rs.contains("mode = {mode}"));
    assert!(!rns_config_rs.contains("\"point_to_point\" => Some(\"point_to_point\")"));
    assert!(interfaces_rs.contains("pub mode: Option<String>"));
    assert!(
        interfaces_rs.contains("let mode = normalize_lora_interface_mode(args.mode.as_deref())?;")
    );
    assert!(interfaces_rs.contains("mode: Some(mode)"));
    assert!(interfaces_rs.contains("mode: runtime_mode"));
    assert!(interfaces_rs.contains("fn cfg_rnode_mode(entry: &Value) -> String"));
    assert!(
        interfaces_rs
            .contains("cfg_str(entry, \"mode\").or_else(|| cfg_str(entry, \"interface_mode\"))")
    );
    assert!(interfaces_rs.contains("\"mode\": mode"));
    assert!(ble_rs.contains("pub mode: Option<String>"));
    assert!(ble_rs.contains("rnode_interface_mode_value(args.mode.as_deref())"));
    assert!(ble_rs.contains("mode,"));
    assert!(!tauri_events_js.contains("ble_rnode_connect_native"));
    assert!(ble_rs.contains("native_mode"));
    assert!(ble_rs.contains("InterfaceMode::from_u8"));
    assert!(rns_runtime_rs.contains("pub mode: rns_interface::traits::InterfaceMode"));
    assert!(interfaces_rs.contains("mode: rnode_runtime_mode(mode)"));
    assert!(ble_rs.contains("BleRNodeInterfaceConfig"));
    assert!(ble_rs.contains("spawn_ble_rnode_runtime_native_with_config_and_options"));
    let tauri_cargo =
        read_source(root.join("crates/ratspeak-tauri/Cargo.toml")).expect("tauri cargo");
    assert!(tauri_cargo.contains("rnode-tcp = [\"ratspeak-runtime/rnode-tcp\""));
    let app_cargo = read_source(root.join("src-tauri/Cargo.toml")).expect("app cargo");
    assert!(app_cargo.contains(r#"features = ["ble", "rnode-tcp", "mobile-throttle", "seed"]"#));
    assert!(!modals_js.contains("var RNODE_PRESETS = {"));
    assert!(!modals_js.contains("var RNODE_REGIONS = {"));
    assert!(!index.contains("<option value=\"americas\""));
    assert!(!index.contains("<option value=\"medium_fast\""));

    let responsive_css =
        read_source(root.join("dashboard/static/css/13-responsive.css")).expect("responsive css");
    assert!(responsive_css.contains(".bottom-sheet .modal-field label"));
    assert!(responsive_css.contains(".bottom-sheet .rs-dialog-field-label"));
    assert!(responsive_css.contains(".bottom-sheet .hub-iface-detail"));
    assert!(responsive_css.contains("font-size: var(--mobile-list-detail-size);"));
    for gone in [
        "#connect-modal",
        "#rnode-modal",
        ".sheet-segmented-tabs",
        ".rs-dialog-checkbox",
    ] {
        assert!(
            !responsive_css.contains(gone),
            "{gone} styled a retired sheet"
        );
    }
}

#[test]
fn conversation_rows_open_mute_and_delete_on_hold_not_swipe() {
    let root = repo_root();
    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    // Hold (touch) or right-click (pointer) opens Mute and Delete…; no swipe acts on a row.
    assert!(lxmf.contains("RS.gestures.attachLongPress(container, {"));
    assert!(lxmf.contains("_openConversationRowMenu(row, { x: e.clientX, y: e.clientY });"));
    assert!(!lxmf.contains("delegated: '.msg-conv-row'"));
    assert!(!lxmf.contains("conv-swipe-delete"));
    assert!(lxmf.contains("{ label: 'Delete…', icon: 'trash', danger: true, onSelect: function() { showConversationDeleteDialog(hash, name); } },"));
    assert!(
        lxmf.contains(
            "return { label: muted ? 'Unmute' : 'Mute', icon: muted ? 'bell' : 'bell-off',"
        )
    );
    // A muted chat raises no in-app alert either.
    assert!(lxmf.contains("if (_messageIsPaper(msg) || _messageIsNote(msg) || _conversationIsMuted(msg.source)) return;"));
    assert!(!lxmf.contains("_swipeHideConversation("));
    assert!(!lxmf.contains("Conversation hidden"));

    let nav = read_source(root.join("dashboard/static/js/nav.js")).expect("nav js");
    assert!(!nav.contains("conv-swipe-delete"));
    let constants =
        read_source(root.join("dashboard/static/js/constants.js")).expect("constants js");
    assert!(!constants.contains("SWIPE_DISTANCE_CONV_DELETE_PX"));

    let messaging_css =
        read_source(root.join("dashboard/static/css/09-messaging.css")).expect("css");
    assert!(messaging_css.contains(".msg-conv-row { touch-action: pan-y; }"));
    assert!(messaging_css.contains(".ui-count.is-muted {"));

    // Every badge total leaves muted chats out; the command is registered.
    let messaging = read_source(root.join("crates/ratspeak-tauri/src/commands/messaging.rs"))
        .expect("messaging commands");
    assert!(messaging.contains("pub async fn set_conversation_muted("));
    assert!(!messaging.contains("get_all_unread_counts"));
    let app = read_source(root.join("src-tauri/src/lib.rs")).expect("app");
    assert!(app.contains("ratspeak_tauri::commands::messaging::set_conversation_muted,"));
}

#[test]
fn empty_ghost_conversations_are_removed_when_leaving_chat_detail() {
    let root = repo_root();
    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    let view_stack =
        read_source(root.join("dashboard/static/js/view_stack.js")).expect("view stack js");

    assert!(lxmf.contains("function _ensureGhostRow(hash)"));
    assert!(lxmf.contains("(opts.ghost ? ' data-ghost=\"true\"' : '')"));
    assert!(
        lxmf.contains("_conversationRowHtml({ hash: hash, last_message: '' }, { ghost: true })")
    );
    assert!(lxmf.contains("function _onChatDetailExit()"));
    assert!(lxmf.contains("function _conversationHasVisibleMessages()"));
    assert!(lxmf.contains("function _mergeOptimisticConversation(convos)"));
    assert!(
        lxmf.contains("if (!_ghostConversationHash || _ghostConversationHash !== exitingHash)")
    );
    assert!(lxmf.contains("_activateConversation(null, 'left_conversation');"));
    assert!(lxmf.contains("if (_conversationHasVisibleMessages())"));
    assert!(lxmf.contains("_removeGhostRow();"));
    assert!(lxmf.contains("cacheDel(exitingHash);"));
    assert!(lxmf.contains("_activateConversation(null, 'left_conversation');"));
    assert!(lxmf.contains("lxmfConversation = [];"));
    assert!(lxmf.contains("convos = _mergeOptimisticConversation(convos);"));
    assert!(lxmf.contains("_renderConversationsFromCache(lxmfConversations || []);"));
    assert!(view_stack.contains("popped.viewId === 'chat-detail'"));
    assert!(view_stack.contains("typeof _onChatDetailExit === 'function'"));
    assert!(view_stack.contains("_onChatDetailExit(popped);"));
}

#[test]
fn message_composer_send_preserves_preexisting_focus_state() {
    let root = repo_root();
    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    let channels = read_source(root.join("dashboard/static/js/channels.js")).expect("channels js");
    let nav = read_source(root.join("dashboard/static/js/nav.js")).expect("nav js");
    let ui_shared =
        read_source(root.join("dashboard/static/js/ui_shared.js")).expect("shared ui js");
    let start = lxmf
        .find("function sendLxmfMessage(")
        .expect("send function");
    let tail = &lxmf[start..];
    let end = tail
        .find("\nfunction triggerFileAttachment")
        .expect("send function end");
    let send_function = &tail[..end];

    assert!(lxmf.contains("function _captureLxmfSendFocusState()"));
    assert!(lxmf.contains("function _consumeLxmfSendFocusState(input)"));
    assert!(
        lxmf.contains("function _finishLxmfComposerSend(input, shouldRestoreFocus, targetHash)")
    );
    // Send button uses split touchstart/mousedown handlers with non-passive
    // preventDefault to keep the soft keyboard up while the long-press timer
    // runs. Both wire `_captureLxmfSendFocusState` so the existing focus-
    // restore pathway in sendLxmfMessage stays valid.
    assert!(lxmf.contains("sendBtn.addEventListener('touchstart'"));
    assert!(lxmf.contains("sendBtn.addEventListener('mousedown'"));
    assert!(lxmf.contains("_captureLxmfSendFocusState();"));
    assert!(
        send_function
            .contains("var shouldRestoreComposerFocus = _consumeLxmfSendFocusState(input);")
    );
    assert!(
        send_function
            .contains("_finishLxmfComposerSend(input, shouldRestoreComposerFocus, targetHash);")
    );
    assert!(
        !send_function.contains("input.focus();"),
        "send must not unconditionally focus the composer after a button send"
    );
    assert!(ui_shared.contains("RS.composer.captureFocus = function(input, focused)"));
    assert!(ui_shared.contains("RS.composer.consumeFocus = function(input)"));
    assert!(ui_shared.contains("RS.composer.focusWithoutScroll = function(input)"));
    assert!(ui_shared.contains("RS.composer.bindTapToSend = function(button, input, onSend)"));
    assert!(ui_shared.contains("RS.composer.bindTypingPolicy = function(input)"));
    assert!(lxmf.contains("RS.composer.bindTypingPolicy(textarea);"));
    assert!(channels.contains("RS.composer.bindTypingPolicy(input);"));
    assert!(channels.contains("RS.composer.bindTapToSend(send, input, channelsSendMessage)"));
    assert!(channels.contains("var shouldRestoreComposerFocus = RS.composer"));
    assert!(channels.contains("RS.composer.consumeFocus(input)"));
    assert!(
        !channels
            .split("function channelsSendMessage()")
            .nth(1)
            .and_then(|tail| tail.split("function _channelsBindUI()").next())
            .expect("channel send function")
            .contains("input.focus();")
    );
    assert!(channels.contains("RS.composer.shouldSendOnEnter(event)"));
    assert!(nav.contains(
        "el.id === 'lxmf-input' || el.id === 'lxmf-title' || el.id === 'channel-message-input'"
    ));
    assert!(nav.contains("document.getElementById('channel-transcript')"));

    let components_css =
        read_source(root.join("dashboard/static/css/07-components.css")).expect("css");
    let messaging_css =
        read_source(root.join("dashboard/static/css/09-messaging.css")).expect("css");
    assert!(!components_css.contains(".message-composer-input"));
    assert!(messaging_css.contains(".cmp-input::-webkit-scrollbar { display: none; }"));
    assert!(messaging_css.contains("overflow-y: auto; scrollbar-width: none;"));

    let responsive_css =
        read_source(root.join("dashboard/static/css/13-responsive.css")).expect("css");
    assert!(responsive_css.contains("overflow-y: auto;"));
    assert!(responsive_css.contains("scrollbar-width: none;"));
}

#[test]
fn conversation_view_scrolls_to_recent_messages_without_yanking_history() {
    let root = repo_root();
    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    let channels = read_source(root.join("dashboard/static/js/channels.js")).expect("channels js");
    let nav = read_source(root.join("dashboard/static/js/nav.js")).expect("nav js");
    let chat_scroll =
        read_source(root.join("dashboard/static/js/chat_scroll.js")).expect("chat scroll js");
    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");

    // One scroll controller, loaded before both transcripts that use it.
    let shared_pos = index
        .find("/static/js/chat_scroll.js?v=")
        .expect("chat scroll script");
    assert!(shared_pos < index.find("/static/js/lxmf.js").expect("lxmf script"));
    assert!(
        shared_pos
            < index
                .find("/static/js/channels.js")
                .expect("channels script")
    );
    assert!(chat_scroll.contains("function wire(container)"));
    assert!(chat_scroll.contains("function capture(container)"));
    assert!(chat_scroll.contains("function pinToBottom(container)"));
    assert!(chat_scroll.contains("function applyAfterRender(container, state, options)"));
    assert!(chat_scroll.contains("function watchImages(container, shouldPin)"));
    assert!(chat_scroll.contains("var states = new WeakMap();"));
    assert!(chat_scroll.contains("state.followLatest = false;"));
    assert!(chat_scroll.contains("state.followLatest = true;"));
    assert!(chat_scroll.contains("state.pinWhenShown = true;"));
    assert!(chat_scroll.contains("new ResizeObserver(function()"));
    assert!(lxmf.contains("RS.chatScroll.wire(container);"));
    assert!(lxmf.contains("var scrollState = RS.chatScroll.capture(container);"));
    assert!(lxmf.contains("RS.chatScroll.applyAfterRender(container, scrollState, options)"));
    assert!(lxmf.contains("RS.chatScroll.watchImages(container, shouldPinMessages);"));
    assert!(!lxmf.contains("function _wireLxmfMessageScroll"));
    assert!(channels.contains("RS.chatScroll.wire(transcript)"));
    assert!(channels.contains("RS.chatScroll.capture(transcript)"));
    assert!(channels.contains("RS.chatScroll.applyAfterRender(transcript, scrollState"));
    assert!(!channels.contains("_channelsTranscriptPinToken"));
    assert!(!channels.contains("transcript.scrollTop = transcript.scrollHeight"));
    assert!(chat_scroll.contains("container.querySelectorAll('img').forEach(function(img)"));
    assert!(chat_scroll.contains("img.addEventListener('load', function()"));
    assert!(lxmf.contains("renderConversation({ forceScrollBottom: true });"));
    assert!(lxmf.contains("renderConversation({ stickToBottom: true });"));
    assert!(
        !lxmf.contains("setTimeout(function() { msgEl.scrollTop = msgEl.scrollHeight; }, 50)"),
        "conversation scrolling must use the central settled-bottom policy"
    );
    assert!(nav.contains("function _chatMessagesNearBottomForKeyboard()"));
    assert!(nav.contains("function _pinChatMessagesToBottomForKeyboard()"));
    assert!(nav.contains("RS.chatScroll.nearBottom(msgContainer)"));
    assert!(nav.contains("RS.chatScroll.pinToBottom(msgContainer)"));
    assert!(
        nav.contains("_waitingForKeyboard = !isIOS() && _chatMessagesNearBottomForKeyboard();")
    );
    assert!(nav.contains("function _chatMessagesFollowingForKeyboard()"));
    assert!(nav.contains("return RS.chatScroll.isFollowing(msgContainer);"));
    assert!(nav.contains("if (followIOSChat) _pinChatMessagesToBottomForKeyboard();"));
    assert!(nav.contains(
        "document.documentElement.classList.contains('keyboard-open') && _chatMessagesNearBottomForKeyboard()"
    ));
}

#[test]
fn message_camera_and_photo_attachment_flow_is_native_and_previewed() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("index html");
    assert!(index.contains(r#"id="lxmf-camera-input" accept="image/*" capture="environment""#));
    assert!(index.contains(r#"id="lxmf-video-input" accept="video/*" capture="environment""#));
    assert!(
        !index.contains(r#"id="lxmf-camera-input" accept="image/*,video/*""#),
        "Camera action must request still-image capture instead of the generic media picker"
    );

    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    assert!(lxmf.contains("function triggerCameraAttachment()"));
    assert!(lxmf.contains("function triggerVideoAttachment()"));
    assert!(lxmf.contains("var input = document.getElementById('lxmf-camera-input');"));
    assert!(lxmf.contains("var input = document.getElementById('lxmf-video-input');"));
    assert!(
        lxmf.contains("{ label: 'Camera', icon: 'camera', onSelect: triggerCameraAttachment }")
    );
    assert!(lxmf.contains("{ label: 'Video', icon: 'video', onSelect: triggerVideoAttachment }"));
    assert!(lxmf.contains("function _pendingAttachmentName(file)"));
    assert!(lxmf.contains("function _chooseImageSize(file, inspection)"));
    assert!(lxmf.contains("RS.invoke('inspect_image_attachment_stage'"));
    assert!(lxmf.contains("RS.invoke('prepare_image_attachment_stage'"));
    assert!(lxmf.contains("meta: '~' + prettySize(estimate)"));
    assert!(lxmf.contains("Location and camera details are removed."));
    assert!(!lxmf.contains("createImageBitmap("));
    assert!(!lxmf.contains("document.createElement('canvas')"));
    assert!(lxmf.contains("pendingFile.preview_url = _imagePreviewUrl("));
    assert!(lxmf.contains("thumb: isImage ? lxmfPendingFile.preview_url || '' : '',"));
    assert!(lxmf.contains("URL.revokeObjectURL(pending.preview_url)"));
    // The preview sits inside the composer pill; its thumbnail URL is escaped there.
    let composer = read_source(root.join("dashboard/static/js/composer.js")).expect("composer js");
    assert!(composer.contains("'<img class=\"cmp-thumb\" src=\"' + esc(o.thumb) + '\" alt=\"\">'"));

    let messaging_css =
        read_source(root.join("dashboard/static/css/09-messaging.css")).expect("css");
    assert!(messaging_css.contains(".cmp-thumb {"));
    assert!(messaging_css.contains("object-fit: cover;"));
    assert!(messaging_css.contains(".cmp-preview-text {"));
}

#[test]
fn image_size_choices_are_bounded_shared_and_outcome_level() {
    let root = repo_root();
    let runtime = read_source(root.join("crates/ratspeak-runtime/src/image_attachment.rs"))
        .expect("image attachment runtime");
    let state =
        read_source(root.join("crates/ratspeak-runtime/src/state.rs")).expect("runtime state");
    let messaging = read_source(root.join("crates/ratspeak-tauri/src/commands/messaging.rs"))
        .expect("messaging commands");
    let shell = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri shell");
    let dialogs = read_source(root.join("dashboard/static/js/dialogs.js")).expect("shared dialogs");
    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("messaging js");

    assert!(runtime.contains("pub const IMAGE_SIZE_PROMPT_BYTES: usize = 1_000_000;"));
    assert!(runtime.contains("Self::Small => Some(250_000)"));
    assert!(runtime.contains("Self::Medium => Some(750_000)"));
    assert!(runtime.contains("Self::Large => Some(2_000_000)"));
    assert!(runtime.contains("pub const IMAGE_MAX_PIXELS: u64 = 16_000_000;"));
    assert!(runtime.contains("pub const IMAGE_PREVIEW_MAX_EDGE: u32 = 192;"));
    assert!(runtime.contains("Animated images must be sent as files"));
    assert!(runtime.contains("original.apply_orientation(orientation)"));
    assert!(state.contains("pub image_preparation_lock: tokio::sync::Mutex<()>"));
    assert!(state.contains("!staged.image_preparing"));
    assert!(state.contains("finish_staged_image_preparation"));
    assert!(messaging.contains("tokio::task::spawn_blocking(move ||"));
    assert!(messaging.contains("prepare_image_attachment("));
    assert!(messaging.contains("\"image_size_prompt_bytes\""));
    for command in [
        "inspect_image_attachment_stage",
        "prepare_image_attachment_stage",
        "mark_image_attachment_stage_as_file",
    ] {
        assert!(shell.contains(command));
    }
    assert!(dialogs.contains("function rsChoice(opts)"));
    assert!(dialogs.contains("opts.sheetClass"));
    assert!(dialogs.contains("_rsText('span', 'trail', choice.meta)"));
    assert!(lxmf.contains("size: 'md',"));
    assert!(lxmf.contains("title: 'Photo size'"));
    assert!(lxmf.contains("meta: '~' + prettySize(estimate)"));
    assert!(lxmf.contains("if (pendingAttachment.preparing)"));
    assert!(!lxmf.contains("createImageBitmap("));
    assert!(!lxmf.contains("document.createElement('canvas')"));
}

#[test]
fn message_media_viewer_links_and_native_saves_are_wired() {
    let root = repo_root();
    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    assert!(lxmf.contains("function linkifyMessageText(text)"));
    assert!(lxmf.contains("class=\"rs-message-link\""));
    assert!(lxmf.contains("function openImageViewer(img)"));
    assert!(lxmf.contains("lightbox-zoomable"));
    assert!(lxmf.contains("function _wireImageViewerSwipeDismiss(viewer, stage, img)"));
    assert!(lxmf.contains("viewer.classList.toggle('is-zoomed', zoomed);"));
    assert!(lxmf.contains("Math.abs(dy) > 64"));
    assert!(lxmf.contains("if (e.target === stage) closeImageViewer();"));
    assert!(lxmf.contains("function _canCopyDownloadedImages()"));
    assert!(lxmf.contains("if (typeof isAndroid === 'function' && isAndroid()) return false;"));
    assert!(lxmf.contains("function _syncImageViewerActions(viewer)"));
    assert!(lxmf.contains("copyBtn.hidden = !canCopy;"));
    assert!(lxmf.contains("_saveDownloadedMediaFile(file, { preferPhotos: true })"));
    assert!(lxmf.contains("Saved to Photos"));
    let chat_scroll =
        read_source(root.join("dashboard/static/js/chat_scroll.js")).expect("chat scroll js");
    assert!(chat_scroll.contains("function compensateImageLoad(container, img, before)"));
    assert!(lxmf.contains("function _messageHasTransferPayload(msg)"));
    assert!(lxmf.contains("function _messageCanCancelSend(msg)"));
    assert!(lxmf.contains("function _messageCanCancelTransfer(msg)"));
    assert!(
        lxmf.contains("if (msg.state === 'sent') return _messageDeliveryMethod(msg) === 'direct';")
    );
    assert!(lxmf.contains("function _messageTransferPayloadSize(msg)"));
    assert!(lxmf.contains("function _messageShowsTransferPercent(msg)"));
    assert!(lxmf.contains("lxmfLimits.efficient_resource_bytes || 1048575"));
    assert!(lxmf.contains("if (!_messageShowsTransferPercent(msg)) return null;"));
    assert!(lxmf.contains("if (!_messageCanCancelSend(msg)) return '';"));
    assert!(lxmf.contains("aria-label=\"Cancel sending message\">Cancel</button>"));
    assert!(lxmf.contains("message: 'Cancel preparation and retries for this message?'"));
    // Cancel takes the time's place on the last line while a send can still stop.
    assert!(lxmf.contains("(canCancelSend && !imageCancels ? '' : '<time class=\"msg-clock\""));
    assert!(lxmf.contains("(canCancelSend && !imageCancels ? _messageInlineCancelHtml(msg) : '')"));

    let state_js = read_source(root.join("dashboard/static/js/state.js")).expect("state js");
    assert!(state_js.contains("saveImageToPhotos"));
    assert!(state_js.contains("saveFileDocument"));
    assert!(state_js.contains("window.RS.invoke('save_stored_attachment_native'"));
    assert!(!state_js.contains("data_base64: result.data_base64 || ''"));
    assert!(state_js.contains("window.RS.openExternalUrl"));
    assert!(state_js.contains("open_external_url"));

    let nav_js = read_source(root.join("dashboard/static/js/nav.js")).expect("nav js");
    assert!(nav_js.contains("RS.closeImageViewer"));

    let messaging_css =
        read_source(root.join("dashboard/static/css/09-messaging.css")).expect("css");
    assert!(
        messaging_css
            .contains(".msg-row .msg-bubble--media { padding: 0; background: transparent; }")
    );
    assert!(messaging_css.contains("max-width: min(72%, 520px);"));
    assert!(messaging_css.contains(".msg-bubble { --msg-img: 300px; }"));
    assert!(messaging_css.contains(".image-viewer-img.is-dragging"));
    assert!(messaging_css.contains("touch-action: pan-x pinch-zoom;"));
    assert!(messaging_css.contains(".image-viewer.is-zoomed .image-viewer-stage"));
    assert!(messaging_css.contains(".image-viewer"));
    assert!(messaging_css.contains(".rs-message-link"));

    let android_activity = read_source(
        root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt"),
    )
    .expect("android main activity");
    assert!(android_activity.contains("fun saveImageToPhotos("));
    assert!(android_activity.contains("MediaStore.Images.Media.RELATIVE_PATH"));
    assert!(android_activity.contains("Pictures/Ratspeak"));
    assert!(android_activity.contains("fun saveFileDocument("));
    assert!(android_activity.contains("fun openExternalUrl(url: String): Boolean"));

    let tauri_lib = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri lib");
    assert!(tauri_lib.contains("async fn open_external_url(app: tauri::AppHandle, url: String)"));
    assert!(tauri_lib.contains("app.run_on_main_thread(move ||"));
    assert!(tauri_lib.contains("rx.recv_timeout(Duration::from_secs(15))"));
    assert!(tauri_lib.contains("fn save_image_to_photos("));
    assert!(tauri_lib.contains("performChangesAndWait"));
    assert!(tauri_lib.contains("PHAssetChangeRequest"));
}

#[test]
fn voice_and_capture_paths_preflight_media_permissions() {
    let root = repo_root();
    let manifest = read_source(root.join("src-tauri/gen/android/app/src/main/AndroidManifest.xml"))
        .expect("android manifest");
    assert!(manifest.contains("android.permission.CAMERA"));
    assert!(manifest.contains("android.permission.RECORD_AUDIO"));
    assert!(manifest.contains("android.permission.WAKE_LOCK"));
    assert!(manifest.contains("android.hardware.camera.any"));
    assert!(manifest.contains("android.hardware.microphone"));

    let activity = read_source(
        root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt"),
    )
    .expect("main activity");
    let call_audio =
        read_source(root.join(
            "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakCallAudio.kt",
        ))
        .expect("Android call audio owner");
    let memo_audio = read_source(root.join(
        "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakVoiceMemoAudio.kt",
    ))
    .expect("Android voice memo audio owner");
    let service =
        read_source(root.join(
            "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakService.kt",
        ))
        .expect("Android foreground service");
    assert!(activity.contains("MEDIA_PERMISSION_REQUEST_CODE"));
    assert!(activity.contains("fun hasMediaPermissions(audio: Boolean, camera: Boolean): Boolean"));
    assert!(activity.contains(
        "fun requestMediaPermissions(audio: Boolean, camera: Boolean, requestId: String)"
    ));
    assert!(activity.contains("window._onAndroidMediaPermissionResult"));
    assert!(activity.contains("mediaPlaybackRequiresUserGesture = false"));
    assert!(activity.contains("fun playCallRingtone(mode: String)"));
    assert!(activity.contains("fun stopCallRingtone()"));
    assert!(activity.contains("fun playCallTimeoutCue(): Boolean"));
    assert!(activity.contains("fun primeCallAudioRoute(role: String)"));
    assert!(activity.contains("fun startCallAudioRoute(role: String, sessionToken: String)"));
    assert!(activity.contains("fun stopCallAudioRoute()"));
    assert!(call_audio.contains("fun startForSession("));
    assert!(call_audio.contains("fun promoteCaptureForSession("));
    assert!(call_audio.contains("fun demoteCaptureForSession("));
    assert!(activity.contains("fun playCallRingtone(mode: String): Boolean"));
    assert!(activity.contains("runOnMainForBoolean"));
    assert!(activity.contains("AUDIOFOCUS_REQUEST_GRANTED"));
    assert!(activity.contains("AudioManager.STREAM_RING"));
    assert!(activity.contains("AudioAttributes.USAGE_VOICE_COMMUNICATION"));
    assert!(activity.contains("volumeControlStream = AudioManager.STREAM_VOICE_CALL"));
    assert!(call_audio.contains("syncProximity(application, preferEarpiece)"));
    assert!(call_audio.contains("PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK"));
    assert!(call_audio.contains("isWakeLockLevelSupported"));
    assert!(call_audio.contains("PowerManager.RELEASE_FLAG_WAIT_FOR_NO_PROXIMITY"));
    assert!(call_audio.contains("route = requestedRoute"));
    assert!(activity.contains("AudioAttributes.USAGE_VOICE_COMMUNICATION_SIGNALLING"));
    assert!(activity.contains("AudioAttributes.USAGE_NOTIFICATION_RINGTONE"));
    assert!(activity.contains("audioManager.setCommunicationDevice(route)"));
    assert!(call_audio.contains("private fun requestFocus(manager: AudioManager): Boolean"));
    assert!(call_audio.contains("RatspeakMobilePolicy.callSessionOwns(ownerToken, sessionToken)"));
    assert!(activity.contains("RatspeakVoiceAudio.stop()"));
    assert!(call_audio.contains("fun stopForSession("));
    assert!(service.contains("CountDownLatch"));
    assert!(service.contains("ensureReadyForMicrophoneCapture"));
    assert!(service.contains("ready.await"));
    assert!(memo_audio.contains("fun lastStartFailureCode(): String"));
    assert!(memo_audio.contains("lateinit var listener"));
    assert!(memo_audio.contains("voiceMemoInterruptionOwns"));
    assert!(memo_audio.contains("RatspeakAndroidObservers.voiceMemoAudioInterruption"));
    assert!(activity.contains("isVoiceMemoAudioSessionActive(token)"));
    assert!(activity.contains("handleAudioInterruption"));

    let voice_audio = read_source(root.join(
        "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakVoiceAudio.kt",
    ))
    .expect("android voice audio");
    assert!(voice_audio.contains("object RatspeakVoiceAudio"));
    assert!(voice_audio.contains("AudioAttributes.USAGE_VOICE_COMMUNICATION"));
    assert!(voice_audio.contains("AudioAttributes.USAGE_MEDIA"));
    assert!(voice_audio.contains("fun startVoiceMemoPlayback("));
    assert!(voice_audio.contains("fun playbackHeadFrames(): Long"));
    assert!(voice_audio.contains("fun voiceMemoStartupPrimeFrames(): Long"));
    assert!(voice_audio.contains("fun voiceMemoPlaybackStarted(): Boolean"));
    assert!(voice_audio.contains("fun finishVoiceMemoInput(): Boolean"));
    assert!(voice_audio.contains("AudioAttributes.CONTENT_TYPE_SPEECH"));
    assert!(voice_audio.contains("AudioFormat.ENCODING_PCM_FLOAT"));
    assert!(voice_audio.contains("AudioFormat.ENCODING_PCM_16BIT"));
    assert!(voice_audio.contains("AudioTrack.MODE_STREAM"));
    assert!(voice_audio.contains("AudioTrack.WRITE_BLOCKING"));
    assert!(voice_audio.contains("AudioTrack.WRITE_NON_BLOCKING"));
    assert!(voice_audio.contains("setStartThresholdInFrames"));
    assert!(voice_audio.contains("RatspeakMobilePolicy.voiceMemoStartupFrames("));
    assert!(voice_audio.contains("active.startThresholdInFrames"));
    assert!(voice_audio.contains("trackSubmittedFrames += writtenFrames.toLong()"));
    let memo_encoding_order = voice_audio
        .split("if (usage == AudioAttributes.USAGE_MEDIA)")
        .nth(1)
        .and_then(|source| source.split("} else {").next())
        .expect("voice memo encoding preference");
    let memo_pcm16 = memo_encoding_order
        .find("AudioFormat.ENCODING_PCM_16BIT")
        .expect("voice memos prefer PCM16");
    let memo_float = memo_encoding_order
        .find("AudioFormat.ENCODING_PCM_FLOAT")
        .expect("voice memos retain float fallback");
    assert!(memo_pcm16 < memo_float);
    assert!(voice_audio.contains("if (written > 0)"));
    assert!(voice_audio.contains("maybeStartAfterWrite(active)"));
    assert!(!voice_audio.contains("created.play()"));
    let first_write = voice_audio
        .find("val written = if (trackEncoding")
        .expect("initial AudioTrack write");
    let first_play = voice_audio[first_write..]
        .find("active.play()")
        .map(|offset| first_write + offset)
        .expect("AudioTrack starts after its initial write");
    assert!(first_write < first_play);
    assert!(voice_audio.contains("fun lastError(): String"));

    let state_js = read_source(root.join("dashboard/static/js/state.js")).expect("state js");
    assert!(state_js.contains("window.RS.mediaPermissions"));
    assert!(state_js.contains("window.RS.audioPlayback"));
    assert!(state_js.contains("function _rsNativeAndroidAudioAvailable()"));
    assert!(state_js.contains("if (_rsNativeAndroidAudioAvailable()) return null;"));
    assert!(state_js.contains("installUnlock: _rsInstallAudioPlaybackUnlock"));
    assert!(state_js.contains("window.RatspeakAndroid.requestMediaPermissions"));
    assert!(state_js.contains("function _rsNativeMicrophonePermission(audio)"));
    assert!(state_js.contains("ctx.state === 'suspended' || ctx.state === 'interrupted'"));
    assert!(!state_js.contains(
        "_rsAudioPlaybackUnlocked = ctx.state === 'running' || ctx.state === 'interrupted'"
    ));
    assert!(state_js.contains("ctx.state !== 'interrupted' &&"));
    assert!(state_js.contains("ctx.state !== 'closed'"));
    assert!(state_js.contains("isTauriMobile() &&"));
    assert!(state_js.contains("isIOS()"));
    assert!(state_js.contains("RS.invoke('request_microphone_permission')"));
    assert!(state_js.contains("navigator.mediaDevices.getUserMedia"));

    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    assert!(lxmf.contains("function _voiceEnsureMicrophonePermission()"));
    let voice_mic_permission = lxmf
        .split("function _voiceEnsureMicrophonePermission()")
        .nth(1)
        .and_then(|tail| tail.split("function _voiceEnsurePlaybackReady()").next())
        .expect("voice microphone permission function");
    assert!(!voice_mic_permission.contains("isTauriDesktop"));
    assert!(lxmf.contains("function _voiceEnsurePlaybackReady()"));
    let playback_ready = lxmf
        .split("function _voiceEnsurePlaybackReady()")
        .nth(1)
        .and_then(|tail| tail.split("function _voiceSyncRingtone()").next())
        .expect("voice playback readiness function");
    assert!(
        playback_ready.contains("if (_androidCallRouteBridge()) return Promise.resolve(true);")
    );
    assert!(
        playback_ready.find("_androidCallRouteBridge()").unwrap()
            < playback_ready.find("RS.audioPlayback.ensure").unwrap()
    );
    assert!(lxmf.contains("function _voiceAfterNextPaint()"));
    assert!(lxmf.contains("function _voiceSetOptimisticOutgoing(hash)"));
    assert!(lxmf.contains("function _voiceBlockMobileNavigation(ms)"));
    assert!(lxmf.contains("var dialToken = ++_voiceDialToken;"));
    assert!(lxmf.contains("function _voiceCancelMemoForCall()"));
    assert!(lxmf.contains("var _voiceAnswerToken = 0;"));
    assert!(lxmf.contains("function _voiceIncomingIsExact(linkId)"));
    assert!(lxmf.contains("RS.invoke('voice_answer', { args: { link_id: expectedLinkId } })"));
    let answer_call = lxmf
        .split("function _voiceAnswerCall()")
        .nth(1)
        .and_then(|tail| tail.split("function _voiceRejectCall()").next())
        .expect("voice answer function");
    assert!(answer_call.contains("incoming.status = 'answering';"));
    assert!(answer_call.contains("_voiceIncomingIsExact(expectedLinkId)"));
    assert!(!answer_call.contains("lxstVoiceState.incoming = null"));
    assert!(lxmf.contains("if (!incoming || incoming.status !== 'ringing')"));
    assert!(lxmf.contains("var terminatedMatches = (!data.link_id) ||"));
    assert!(lxmf.contains(
        "return _voiceCancelMemoForCall().then(_voiceAfterNextPaint).then(_voiceEnsurePlaybackReady).then(_voiceEnsureMicrophonePermission)"
    ));
    assert!(lxmf.contains(
        "return _voiceCancelMemoForCall().then(_voiceEnsurePlaybackReady).then(_voiceEnsureMicrophonePermission)"
    ));
    assert!(lxmf.contains("RS.ringtones.sync(lxstVoiceState)"));
    assert!(lxmf.contains("RS.ringtones.setHandlers({ onOutgoingTimeout"));
    assert!(lxmf.contains("function _voiceSyncNativeAudioRoute(force)"));
    assert!(lxmf.contains("window.RatspeakAndroid.startCallAudioRoute"));
    assert!(lxmf.contains("lxstVoiceState.speakerphone ? 'speaker' : 'earpiece'"));
    assert!(lxmf.contains("function _voiceToggleMute()"));
    assert!(lxmf.contains("function _voiceToggleSpeaker()"));
    assert!(lxmf.contains("function _voicePrimeNativeCallRoute()"));
    assert!(lxmf.contains("_voiceNativeAudioRouteLastSyncAt"));
    assert!(lxmf.contains("_voiceNativeAudioRouteLastSyncAt = Date.now();"));
    assert!(lxmf.contains("voice_set_microphone_muted"));
    assert!(lxmf.contains("voice_restart_speaker"));
    assert!(lxmf.contains("function _voicePeerLookupHash(call)"));
    assert!(
        lxmf.contains("if (call.role === 'outgoing' && lxstVoiceState.lastDialHash) return lxstVoiceState.lastDialHash;")
    );
    assert!(lxmf.contains("function _voicePeerSurfaceTitle(call)"));
    assert!(lxmf.contains("return _voicePeerName(call);"));
    assert!(lxmf.contains("remote_lxmf_destination"));
    assert!(lxmf.contains("lxst-incoming-call-address"));
    assert!(lxmf.contains("data.type === 'outgoing_pending'"));
    assert!(lxmf.contains("data.type === 'outgoing_failed'"));
    assert!(lxmf.contains("case 'available': return 'Calling';"));
    assert!(lxmf.contains(
        "var canShow = lxstVoiceState.available && !!lxmfActiveContact && !activeMatches && !incomingMatches;"
    ));
    assert!(lxmf.contains("_ensureAttachmentMediaPermission({ camera: true })"));
    assert!(lxmf.contains("_ensureAttachmentMediaPermission({ camera: true, audio: true })"));

    let tauri_lib = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri lib");
    assert!(tauri_lib.contains("async fn request_microphone_permission(_app: tauri::AppHandle)"));
    assert!(tauri_lib.contains("fn request_microphone_permission_apple("));
    assert!(tauri_lib.contains("AVCaptureDevice"));
    assert!(tauri_lib.contains("requestAccessForMediaType"));
    assert!(tauri_lib.contains("_app.run_on_main_thread"));
    assert!(tauri_lib.contains("request_microphone_permission,"));

    let mac_info_plist = read_source(root.join("src-tauri/Info.plist")).expect("mac info plist");
    assert!(mac_info_plist.contains("NSMicrophoneUsageDescription"));
    let tauri_conf = read_source(root.join("src-tauri/tauri.conf.json")).expect("tauri conf");
    assert!(tauri_conf.contains(r#""signingIdentity": "-""#));
    assert!(tauri_conf.contains(r#""entitlements": "Entitlements.plist""#));
    let mac_entitlements =
        read_source(root.join("src-tauri/Entitlements.plist")).expect("mac entitlements");
    assert!(mac_entitlements.contains("com.apple.security.device.audio-input"));
    let release_macos = read_source(root.join(".github/workflows/release-macos.yml"))
        .expect("mac release workflow");
    assert!(release_macos.contains(r#""entitlements":"Entitlements.plist""#));

    let voice_rs =
        read_source(root.join("crates/ratspeak-runtime/src/voice.rs")).expect("voice rs");
    assert!(voice_rs.contains("TelephonyService::registered_with_config("));
    assert!(voice_rs.contains("fn coordinated_telephony_service_config()"));
    assert!(voice_rs.contains("announce_on_start: false"));
    assert!(voice_rs.contains("announce_interval: None"));
    assert!(voice_rs.contains("startup_announce_retry_interval: None"));
    // Only a user turning calls on announces; the runtime's start leaves it to
    // the startup announce, which auto-announce may turn off.
    assert!(voice_rs.contains("fn start_voice_service_for_runtime_start("));
    assert!(voice_rs.contains("if publish_presence_update"));
    assert!(!voice_rs.contains("TelephonyRnsEndpoint"));
    assert!(!voice_rs.contains("TelephonyRuntimeCore"));
    assert!(!voice_rs.contains("TelephonyService::new("));
    assert!(voice_rs.contains("fn notify_incoming_call_if_background("));
    assert!(voice_rs.contains("NativeNotification::call("));
    assert!(voice_rs.contains("Incoming call from {label}"));
    assert!(voice_rs.contains("crate::stable_notification_id(&link_hex, 3_000_000)"));
    assert!(voice_rs.contains("remote_lxmf_destination"));
    assert!(voice_rs.contains("fn lxmf_destination_for_identity(identity_hash: [u8; 16])"));
    assert!(voice_rs.contains("const VOICE_CONTACTS_ONLY_NOTICE"));
    assert!(voice_rs.contains("const VOICE_REJECTED_CALL_BLACKHOLE_THRESHOLD: u32 = 10"));
    assert!(voice_rs.contains("fn spawn_contacts_only_notice("));
    assert!(voice_rs.contains("fn cached_zero_hop_path("));
    assert!(voice_rs.contains("suppressed_call_links.insert(link_id);"));
    assert!(voice_rs.contains("TransportQuery::IsBlackholed"));
    assert!(voice_rs.contains("BlackholeReason::RateLimit"));
    assert!(voice_rs.contains("send_ephemeral_opportunistic_message"));
    assert!(voice_rs.contains("pub async fn announce_if_running(state: &AppState)"));
    assert!(voice_rs.contains("static VOICE_MICROPHONE_MUTED: AtomicBool"));
    assert!(voice_rs.contains("pub fn set_microphone_muted("));
    assert!(voice_rs.contains("request_answer(&tx, expected_link_id)"));
    assert!(voice_rs.contains("\"snapshot\": snapshot"));
    assert!(voice_rs.contains("*persisted = Some(payload.clone());"));
    assert!(lxmf.contains("if (status && status.snapshot)"));
    assert!(lxmf.contains("_voiceHandleUpdate(status.snapshot);"));
    let voice_command = read_source(root.join("crates/ratspeak-tauri/src/commands/voice.rs"))
        .expect("voice command");
    assert!(voice_command.contains("pub struct VoiceAnswerArgs"));
    assert!(voice_command.contains("crate::voice::answer(&app_state, expected_link_id)"));
    assert!(voice_rs.contains("enum VoiceAudioControl"));
    assert!(voice_rs.contains("RestartSpeaker { speakerphone: bool }"));
    assert!(voice_rs.contains("async fn restart_speaker("));
    assert!(voice_rs.contains("TelephonyControl::StopAudioStream"));
    assert!(voice_rs.contains("start_microphone_side("));
    assert!(voice_rs.contains("start_android_speaker_side("));
    assert!(voice_rs.contains("RatspeakVoiceAudio.write"));
    assert!(voice_rs.contains("retry_missing_audio("));
    assert!(voice_rs.contains("const VOICE_OUTPUT_GAIN"));
    assert!(voice_rs.contains("const VOICE_NOISE_GATE_OPEN_RMS"));
    assert!(voice_rs.contains("fn update_noise_gate("));
    assert!(voice_rs.contains("fn frame_rms("));
    assert!(voice_rs.contains("fn apply_voice_output_leveling("));
    assert!(voice_rs.contains("builder.clear_pending_audio();"));
    assert!(voice_rs.contains("\"microphone_muted\": microphone_muted()"));
    assert!(voice_rs.contains("TelephonyControl::Announce"));
    assert!(voice_rs.contains("TelephonyServiceEvent::OutgoingCallPending"));
    assert!(voice_rs.contains("TelephonyServiceEvent::OutgoingCallFailed"));
    assert!(voice_rs.contains("fn record_lxst_activity("));
    assert!(voice_rs.contains("producer::lxst_activity(transition)"));

    let runtime_rs =
        read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime lib");
    assert!(runtime_rs.contains("voice::announce_if_running(state),"));
    assert!(runtime_rs.contains("report.lxst_queued = true"));
    assert!(runtime_rs.contains("voice::start_voice_service_for_runtime_start(&state)"));
    assert!(runtime_rs.contains("voice::shutdown_voice_service(state).await"));
    let presence_burst = rust_function_block(&runtime_rs, "execute_announce_burst");
    let presence_build = rust_function_block(&runtime_rs, "try_build_presence_announce_packets");
    let propagation_build = presence_build
        .find("create_propagation_announce_packet()")
        .expect("propagation component build");
    let delivery_build = presence_build
        .find("create_coordinated_announce_packet()")
        .expect("delivery component build");
    assert!(
        propagation_build < delivery_build,
        "a failed sibling build must not consume the delivery ratchet"
    );
    assert!(presence_burst.contains("if report.lxmf_delivery_queued"));
    assert_eq!(
        presence_burst.matches("tokio::time::timeout(").count(),
        3,
        "transport admission, interface dispatch and LXST admission must remain bounded"
    );
    assert!(
        presence_burst
            .contains("LXST telephony announce suppressed because delivery was not admitted")
    );

    let notification_rs =
        read_source(root.join("crates/ratspeak-core/src/notification.rs")).expect("notification");
    assert!(notification_rs.contains("NativeNotificationKind::Call"));
    assert!(notification_rs.contains("NativeNotificationKind::Channel"));
    assert!(notification_rs.contains("pub fn call("));
    assert!(notification_rs.contains("pub fn channel("));

    let notifier_rs =
        read_source(root.join("crates/ratspeak-tauri/src/notifier.rs")).expect("notifier");
    assert!(notifier_rs.contains("NativeNotificationKind::Call => \"ratspeak_calls\""));
    assert!(notifier_rs.contains("| ratspeak_core::NativeNotificationKind::Channel"));
    assert!(notifier_rs.contains("builder.action_type_id(thread_id)"));
    assert!(notifier_rs.contains("builder = builder.sound(\"default\")"));
    let tauri_events =
        read_source(root.join("dashboard/static/js/tauri_events.js")).expect("tauri events");
    assert!(tauri_events.contains("notification.actionTypeId"));

    let ringtone_js =
        read_source(root.join("dashboard/static/js/voice_ringtones.js")).expect("ringtone js");
    assert!(ringtone_js.contains("var RATSPEAK_RINGTONE_LOOP_MS = 3200"));
    assert!(ringtone_js.contains("var RATSPEAK_RINGTONE_E5_HZ = 659.255114"));
    assert!(ringtone_js.contains("var RATSPEAK_RINGTONE_G5_HZ = 783.990872"));
    assert!(ringtone_js.contains("var RATSPEAK_RINGTONE_B5_HZ = 987.766603"));
    assert!(ringtone_js.contains("var RATSPEAK_RINGTONE_INCOMING_NOTES = ["));
    assert!(ringtone_js.contains(
        "{ startMs: 300, freqHz: RATSPEAK_RINGTONE_B5_HZ, durationMs: 168, gain: 1.00 }"
    ));
    assert!(ringtone_js.contains("var RATSPEAK_RINGTONE_OUTGOING_NOTES = ["));
    assert!(ringtone_js.contains(
        "{ startMs: 1560, freqHz: RATSPEAK_RINGTONE_G5_HZ, durationMs: 96, gain: 0.68 }"
    ));
    assert!(ringtone_js.contains("var RATSPEAK_RINGTONE_INCOMING_GAIN = 0.36"));
    assert!(ringtone_js.contains("var RATSPEAK_RINGTONE_OUTGOING_GAIN = 0.18"));
    assert!(ringtone_js.contains("var RATSPEAK_RINGTONE_INCOMING_GLIDE_CENTS = 7.0"));
    assert!(ringtone_js.contains("var RATSPEAK_RINGTONE_OUTGOING_GLIDE_CENTS = -4.0"));
    assert!(ringtone_js.contains("ctx.createBuffer(1, sampleCount, sampleRate)"));
    assert!(ringtone_js.contains("source.loop = true"));
    assert!(ringtone_js.contains("var OUTGOING_TIMEOUT_MS = 25000"));
    assert!(ringtone_js.contains("playCallRingtone"));
    assert!(ringtone_js.contains("playCallTimeoutCue"));
    assert!(ringtone_js.contains("stopCallRingtone"));
    assert!(ringtone_js.contains("if (!activeNodes.length) return;"));
    assert!(ringtone_js.contains("if (started === false)"));
    assert!(ringtone_js.contains("playTimeoutCue();"));
    assert!(ringtone_js.contains("active.status !== 'established'"));
    assert!(activity.contains("private const val CALL_RINGTONE_LOOP_MS = 3200L"));
    assert!(activity.contains("private const val CALL_RINGTONE_E5_HZ = 659.255114"));
    assert!(activity.contains("private const val CALL_RINGTONE_G5_HZ = 783.990872"));
    assert!(activity.contains("private const val CALL_RINGTONE_B5_HZ = 987.766603"));
    assert!(activity.contains(
        "CALL_RINGTONE_INCOMING_START_MS = longArrayOf(0L, 150L, 300L, 780L, 920L, 1070L)"
    ));
    assert!(
        activity.contains("CALL_RINGTONE_OUTGOING_START_MS = longArrayOf(0L, 180L, 1560L, 1710L)")
    );
    assert!(activity.contains("private const val CALL_RINGTONE_INCOMING_VOLUME = 0.36"));
    assert!(activity.contains("private const val CALL_RINGTONE_OUTGOING_VOLUME = 0.18"));
    assert!(activity.contains("private const val CALL_TIMEOUT_CUE_MS = 520L"));
    assert!(activity.contains("mode.equals(\"timeout\", ignoreCase = true) -> \"timeout\""));
    assert!(
        activity.contains(
            "private val CALL_RINGTONE_INCOMING_PARTIALS = doubleArrayOf(0.74, 0.18, 0.08)"
        )
    );
    assert!(
        activity.contains(
            "private val CALL_RINGTONE_OUTGOING_PARTIALS = doubleArrayOf(0.80, 0.15, 0.05)"
        )
    );
    assert!(activity.contains("private fun raisedCosine(progress: Double): Double"));
    assert!(activity.contains("track.setLoopPoints(0, frameCount, -1)"));

    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    assert!(index.contains("/static/js/state.js?v=ui-20260924-4"));
    assert!(index.contains("/static/js/voice_ringtones.js?v=ui-20260924-4"));
    assert!(index.contains("/static/js/lxmf.js?v=ui-20260924-4"));
    assert!(index.contains("/static/js/tauri_events.js?v=ui-20260924-4"));
    assert!(index.contains("id=\"lxst-call-global-mute-btn\""));
    assert!(index.contains("id=\"lxst-call-global-speaker-btn\""));
    assert!(index.contains("id=\"lxst-call-mute-btn\""));
    assert!(index.contains("id=\"lxst-call-speaker-btn\""));
    let ringtone_pos = index
        .find("/static/js/voice_ringtones.js")
        .expect("ringtone script");
    let lxmf_pos = index.find("/static/js/lxmf.js").expect("lxmf script");
    assert!(ringtone_pos < lxmf_pos);

    let tauri_events =
        read_source(root.join("dashboard/static/js/tauri_events.js")).expect("tauri events js");
    assert!(tauri_events.contains("RS.audioPlayback.installUnlock();"));
    assert!(!tauri_events.contains("RS.audioPlayback.ensure({ installUnlock: true })"));

    let activity_js =
        read_source(root.join("dashboard/static/js/activity.js")).expect("activity js");
    assert!(activity_js.contains("calls: 'Calls'"));
    assert!(activity_js.contains("'lxst.call': 'Call'"));
    assert!(activity_js.contains("'lxst.media': 'Call media'"));

    let service =
        read_source(root.join(
            "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakService.kt",
        ))
        .expect("android service");
    assert!(service.contains("CALL_CHANNEL_ID = \"ratspeak_calls\""));
    assert!(service.contains("createCallNotificationChannel()"));
    assert!(service.contains("NotificationManager.IMPORTANCE_HIGH"));
    assert!(service.contains("lockscreenVisibility = Notification.VISIBILITY_PUBLIC"));
}

#[test]
fn apple_bluetooth_permission_copy_is_current_and_aligned() {
    let root = repo_root();
    let expected = "Ratspeak uses Bluetooth to connect to hardware nodes and other Bluetooth peers when enabled.";
    for relative in [
        "src-tauri/Info.plist",
        "src-tauri/gen/apple/ratspeak_iOS/Info.plist",
    ] {
        let plist = read_source(root.join(relative)).expect("Apple Info.plist");
        assert_eq!(plist.matches(expected).count(), 2, "{relative}");
        assert!(!plist.contains("Ratlow mesh devices"), "{relative}");
    }
}

#[test]
fn ios_project_model_owns_app_store_info_declarations() {
    let root = repo_root();
    let project =
        read_source(root.join("src-tauri/gen/apple/project.yml")).expect("iOS project model");
    let info = read_source(root.join("src-tauri/gen/apple/ratspeak_iOS/Info.plist"))
        .expect("generated iOS Info.plist");

    for key in [
        "CFBundleURLTypes",
        "NSBluetoothAlwaysUsageDescription",
        "NSBluetoothPeripheralUsageDescription",
        "NSCameraUsageDescription",
        "NSLocalNetworkUsageDescription",
        "NSMicrophoneUsageDescription",
        "NSPhotoLibraryAddUsageDescription",
        "NSPhotoLibraryUsageDescription",
        "UIBackgroundModes",
    ] {
        assert!(project.contains(key), "project.yml must own {key}");
        assert!(
            info.contains(key),
            "generated Info.plist must contain {key}"
        );
    }
    for mode in ["audio", "bluetooth-central", "bluetooth-peripheral"] {
        assert!(project.contains(mode), "project.yml must own {mode}");
        assert!(
            info.contains(mode),
            "generated Info.plist must contain {mode}"
        );
    }
}

#[test]
fn ios_voice_capture_classifies_higher_priority_microphone_ownership() {
    let root = repo_root();
    let platform = read_source(root.join("crates/ratspeak-runtime/src/platform_ios.rs"))
        .expect("iOS platform audio bridge");
    let commands = read_source(root.join("crates/ratspeak-tauri/src/commands/voice.rs"))
        .expect("voice commands");

    assert!(platform.contains("AV_AUDIO_SESSION_ERROR_INSUFFICIENT_PRIORITY"));
    assert!(platform.contains("AV_AUDIO_SESSION_ERROR_SIRI_IS_RECORDING"));
    assert!(platform.contains("msg_send![error, code]"));
    assert!(platform.contains("Another app or call is using the microphone"));
    assert!(commands.contains("microphone_in_use"));
    assert!(commands.contains("AppError::conflict(VOICE_MEMO_AUDIO_BUSY)"));
    assert!(!commands.contains("tracing::warn!(error"));
}

#[test]
fn ios_project_links_runtime_resolved_audio_without_copying_rust_archives() {
    let root = repo_root();
    let model =
        read_source(root.join("src-tauri/gen/apple/project.yml")).expect("iOS project model");
    let generated =
        read_source(root.join("src-tauri/gen/apple/ratspeak.xcodeproj/project.pbxproj"))
            .expect("generated iOS project");

    assert!(model.contains("- path: Externals\n        excludes:\n          - \"**/*.a\""));
    assert!(model.contains("- sdk: AVFAudio.framework"));
    assert!(generated.contains("AVFAudio.framework in Frameworks"));
    assert!(!generated.contains("libapp.a in Resources"));
}

#[test]
fn apple_bundle_identifier_is_consistent_without_migrating_desktop() {
    let root = repo_root();
    let ios_config: serde_json::Value = serde_json::from_str(
        &read_source(root.join("src-tauri/tauri.ios.conf.json")).expect("iOS Tauri config"),
    )
    .expect("valid iOS Tauri config");
    let desktop_config: serde_json::Value = serde_json::from_str(
        &read_source(root.join("src-tauri/tauri.conf.json")).expect("base Tauri config"),
    )
    .expect("valid base Tauri config");
    let project_model =
        read_source(root.join("src-tauri/gen/apple/project.yml")).expect("iOS project model");
    let project = read_source(root.join("src-tauri/gen/apple/ratspeak.xcodeproj/project.pbxproj"))
        .expect("generated iOS project");
    let runtime = read_source(root.join("src-tauri/src/lib.rs")).expect("Tauri runtime");
    let workflow =
        read_source(root.join(".github/workflows/release-ios.yml")).expect("iOS workflow");

    assert_eq!(ios_config["identifier"], "org.ratspeak.apple");
    assert_eq!(desktop_config["identifier"], "org.ratspeak.desktop");
    assert!(project_model.contains("bundleIdPrefix: org.ratspeak.apple"));
    assert!(project_model.contains("PRODUCT_BUNDLE_IDENTIFIER: org.ratspeak.apple"));
    assert_eq!(
        project
            .matches("PRODUCT_BUNDLE_IDENTIFIER = org.ratspeak.apple;")
            .count(),
        2
    );
    let normalized_runtime = runtime.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(normalized_runtime.contains("OsLogger::new( \"org.ratspeak.apple\", \"default\", )"));
    assert!(workflow.contains("org.ratspeak.apple)"));
}

#[test]
fn ios_release_assets_use_supported_single_size_appearance_catalog() {
    let root = repo_root();
    let catalog_dir = root.join("src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset");
    let catalog: serde_json::Value = serde_json::from_str(
        &read_source(catalog_dir.join("Contents.json")).expect("iOS app-icon catalog"),
    )
    .expect("valid iOS app-icon catalog JSON");
    let images = catalog["images"]
        .as_array()
        .expect("iOS app-icon image list");
    assert_eq!(images.len(), 2, "single-size iOS catalog has Any and Dark");

    for image in images {
        assert_eq!(image["idiom"], "universal");
        assert_eq!(image["platform"], "ios");
        assert_eq!(image["size"], "1024x1024");
    }
    assert_eq!(images[0]["filename"], "AppIcon-512@2x.png");
    assert!(images[0]["appearances"].is_null());
    assert_eq!(images[1]["filename"], "AppIcon-512@2x-dark.png");
    assert_eq!(images[1]["appearances"][0]["appearance"], "luminosity");
    assert_eq!(images[1]["appearances"][0]["value"], "dark");

    let mut pngs = fs::read_dir(&catalog_dir)
        .expect("read iOS app-icon catalog")
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            (path.extension().and_then(|ext| ext.to_str()) == Some("png"))
                .then(|| entry.file_name().to_string_lossy().into_owned())
        })
        .collect::<Vec<_>>();
    pngs.sort();
    assert_eq!(
        pngs,
        ["AppIcon-512@2x-dark.png", "AppIcon-512@2x.png"],
        "unreferenced images make actool report unassigned children"
    );

    let project =
        read_source(root.join("src-tauri/gen/apple/project.yml")).expect("iOS project model");
    assert!(project.contains("CFBundleURLTypes:"));
}

#[test]
fn active_call_surface_is_passive_and_shows_elapsed_duration() {
    let root = repo_root();
    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    assert!(lxmf.contains("function _voiceElapsedLabel()"));
    assert!(lxmf.contains("function _voiceGlobalStatusLabel(active)"));
    assert!(lxmf.contains("return 'Active call' + (elapsed ? ' - ' + elapsed : '');"));
    assert!(lxmf.contains("if (audioIssue) return audioIssue;"));
    assert!(lxmf.contains("Math.max(1"));
    assert!(lxmf.contains("minutes + ':' + (seconds < 10 ? '0' : '') + seconds"));
    assert!(lxmf.contains("function _voiceCallSurfaceAvatarHtml(call, size)"));
    assert!(lxmf.contains("identityAvatar(info.avatarHash || info.address || '', size)"));
    assert!(lxmf.contains("name === 'speaker-on'"));
    assert!(lxmf.contains("lxstVoiceState.speakerphone ? 'speaker-on' : 'speaker'"));
    assert!(lxmf.contains("function _voiceWireHangupProximity(surfaceId, hangupId)"));
    assert!(
        lxmf.contains(
            "_voiceWireHangupProximity('lxst-call-global', 'lxst-call-global-hangup-btn')"
        )
    );
    assert!(!lxmf.contains("function _voiceWireCallSurfaceNavigation(id)"));
    assert!(!lxmf.contains("_voiceOpenActiveConversation();"));

    let messaging_css =
        read_source(root.join("dashboard/static/css/09-messaging.css")).expect("css");
    assert!(messaging_css.contains("cursor: default;"));
    assert!(messaging_css.contains("min-height: 78px;"));
    assert!(messaging_css.contains(".lxst-call-action::before"));
    assert!(messaging_css.contains(".lxst-call-strip-controls"));
    assert!(messaging_css.contains("flex-direction: column;"));
    assert!(messaging_css.contains(".lxst-call-toggle.is-muted::after"));
    assert!(messaging_css.contains(".lxst-call-toggle.is-on"));
    assert!(!messaging_css.contains("box-shadow: inset 0 0 0 1px var(--border-light);"));
    assert!(messaging_css.contains(".lxst-call-strip-title"));
    assert!(messaging_css.contains("overflow-wrap: anywhere;"));
    assert!(messaging_css.contains(".lxst-incoming-call-address"));
    assert!(messaging_css.contains("word-break: break-all;"));
}

#[test]
fn settings_version_display_uses_package_version_api() {
    let root = repo_root();
    let dependency_set: serde_json::Value = serde_json::from_str(
        &read_source(root.join("release/dependency-set.json")).expect("dependency set"),
    )
    .expect("valid dependency set");
    let version_file = read_source(root.join("VERSION")).expect("display version");
    assert_eq!(
        version_file.trim(),
        dependency_set["product"]["displayVersion"]
            .as_str()
            .expect("display version")
    );

    let system_rs =
        read_source(root.join("crates/ratspeak-tauri/src/commands/system.rs")).expect("system rs");
    assert!(system_rs.contains("env!(\"CARGO_PKG_VERSION\")"));
    assert!(system_rs.contains("RATSPEAK_DISPLAY_VERSION"));
    assert!(system_rs.contains("GITHUB_REF_NAME"));
    assert!(system_rs.contains("strip_prefix('v')"));
    assert!(!system_rs.contains("\"version\": \"1.0.13\""));

    let tauri_build =
        read_source(root.join("crates/ratspeak-tauri/build.rs")).expect("tauri crate build");
    assert!(tauri_build.contains("../../VERSION"));
    assert!(tauri_build.contains("cargo::rustc-env=RATSPEAK_DISPLAY_VERSION"));

    let index = read_source(root.join("dashboard/index.html")).expect("index");
    // The version lives in About, beside the app icon; the nav and the Tip box no longer carry it.
    assert!(!index.contains("id=\"settings-version-sidebar\""));
    assert!(!index.contains("class=\"system-data-tip\""));
    let about = index
        .split("id=\"panel-settings-about\"")
        .nth(1)
        .expect("About panel");
    assert!(about.contains("id=\"settings-about-version\""));
    assert!(about.contains("id=\"settings-update-label\""));
    assert!(about.contains("id=\"settings-update-btn\""));

    let settings_js = read_source(root.join("dashboard/static/js/settings.js")).expect("settings");
    assert!(settings_js.contains("function renderSettingsVersion()"));
    assert!(settings_js.contains("RS.invoke('api_version')"));
    assert!(settings_js.contains("_settingsVersionLine = ['Version ' + version,"));
    assert!(settings_js.contains("data.lxmf ? 'LXMF ' + data.lxmf : ''"));
    assert!(settings_js.contains("RATSPEAK_RELEASE_LATEST_URL"));
    assert!(settings_js.contains("https://api.github.com/repos/ratspeak/Ratspeak/releases/latest"));
    assert!(settings_js.contains("function promptRatspeakUpdateCheck"));
    assert!(settings_js.contains("title: 'Check for updates?'"));
    assert!(settings_js.contains("confirmText: 'Continue'"));
    assert!(settings_js.contains("cancelText: 'Cancel'"));
    assert!(!settings_js.contains("Are you sure?"));
    assert!(settings_js.contains("function checkRatspeakUpdate"));
    assert!(settings_js.contains("function _settingsVersionSuffixRank"));
    assert!(settings_js.contains("replace(/(\\d)-([a-z]+)$/i, '$1$2')"));
    assert!(settings_js.contains("fetch(RATSPEAK_RELEASE_LATEST_URL"));
    assert!(settings_js.contains("function _settingsShowUpdateAvailable(release, currentVersion)"));
    assert!(settings_js.contains("title: 'Update available'"));
    assert!(settings_js.contains("label.textContent = 'You’re up to date.';"));
    assert!(settings_js.contains("label.textContent = 'Couldn’t check for updates';"));
    assert!(settings_js.contains("' is available'"));
    assert!(settings_js.contains("RS.invoke('set_ui_state', { key: 'update_last_checked'"));
    assert!(settings_js.contains("'Last checked: ' + full"));
    assert!(settings_js.contains("For privacy, Ratspeak doesn't update itself."));
    assert!(settings_js.contains("RS.markdown.render(body"));
    assert!(!settings_js.contains("data.html_url"));

    let nav_js = read_source(root.join("dashboard/static/js/nav.js")).expect("nav");
    assert!(
        !nav_js.contains("about-modal"),
        "About is a Settings section, not a modal"
    );
    assert!(!nav_js.contains("v1.0.7"));

    let dialogs_js = read_source(root.join("dashboard/static/js/dialogs.js")).expect("dialogs");
    assert!(dialogs_js.contains("function rsAlert(opts)"));

    let settings_css = read_source(root.join("dashboard/static/css/10-network-settings.css"))
        .expect("settings css");
    assert!(settings_css.contains(".settings-about-icon"));
    let forms_css = read_source(root.join("dashboard/static/css/06-forms.css")).expect("forms css");
    assert!(!forms_css.contains(".system-data-tip"));

    let tauri_conf = read_source(root.join("src-tauri/tauri.conf.json")).expect("tauri conf");
    assert!(
        tauri_conf.contains("connect-src 'self' ipc: http://ipc.localhost https://api.github.com")
    );
    let tauri_conf_json: serde_json::Value =
        serde_json::from_str(&tauri_conf).expect("valid Tauri config");
    assert_eq!(
        tauri_conf_json["bundle"]["android"]["versionCode"],
        dependency_set["product"]["platformBuilds"]["androidVersionCode"]
    );
    assert_eq!(
        tauri_conf_json["bundle"]["iOS"]["bundleVersion"],
        dependency_set["product"]["platformBuilds"]["iosBundleVersion"]
    );
    assert_eq!(
        tauri_conf_json["bundle"]["iOS"]["minimumSystemVersion"], "15.0",
        "Tauri CLI 2.12 defaults iOS to 15.0; keep it equal to project.yml"
    );
    assert_eq!(
        tauri_conf_json["bundle"]["resources"]["../third_party/opus-rs-0.1.42-COPYING"],
        "third-party/opus-rs-0.1.42-COPYING.txt"
    );

    let android_gradle = read_source(root.join("src-tauri/gen/android/app/build.gradle.kts"))
        .expect("android gradle");
    assert!(android_gradle.contains("fun ratspeakDisplayVersionName()"));
    assert!(android_gradle.contains("../../../VERSION"));
    assert!(android_gradle.contains("versionName = ratspeakDisplayVersionName()"));
}

#[test]
fn release_workflows_build_once_and_publish_only_after_complete_aggregation() {
    let root = repo_root();
    let dependency_set: serde_json::Value = serde_json::from_str(
        &read_source(root.join("release/dependency-set.json")).expect("dependency set"),
    )
    .expect("valid dependency set");
    let components = dependency_set["components"]
        .as_array()
        .expect("component array");
    let release_note_fragments = [
        "A muted conversation's messages still arrive, without notifications",
        "Adding a contact or starting a message with someone's identity hash",
    ];

    for workflow_path in [
        ".github/workflows/ci.yml",
        ".github/workflows/build-desktop.yml",
    ] {
        let workflow = read_source(root.join(workflow_path)).expect("build workflow");
        for component in components {
            let commit = component["commit"].as_str().expect("component commit");
            assert!(
                workflow.contains(commit),
                "{workflow_path} must build reviewed component commit {commit}"
            );
        }
    }

    let build_desktop =
        read_source(root.join(".github/workflows/build-desktop.yml")).expect("desktop build");
    for required in [
        "source-integrity.mjs github-outputs",
        "cache-bin: true",
        "key: tauri-${{ steps.source.outputs.tauri_cli }}",
        "scripts/release/install-tauri-cli.sh \"${{ steps.source.outputs.tauri_cli }}\"",
    ] {
        assert!(
            build_desktop.contains(required),
            "build-desktop.yml is missing {required}"
        );
    }
    assert!(!build_desktop.contains("cargo install tauri-cli --version"));

    for workflow_path in [
        ".github/workflows/release-android.yml",
        ".github/workflows/release-desktop.yml",
        ".github/workflows/release-ios.yml",
        ".github/workflows/release-macos.yml",
        ".github/workflows/release-windows.yml",
    ] {
        let workflow = read_source(root.join(workflow_path)).expect("release workflow");
        assert!(workflow.contains("source-integrity.mjs github-outputs"));
        assert!(workflow.contains("source-integrity.mjs verify-release-source"));
        assert!(workflow.contains("bom --output") || workflow.contains("\"bom\""));
        assert!(!workflow.contains("RATSPEAK_RSRETICULUM_REF:"));
        assert!(workflow.contains("cache-bin: true"));
        assert!(workflow.contains("key: tauri-${{ steps.source.outputs.tauri_cli }}"));
        assert!(workflow.contains("scripts/release/install-tauri-cli.sh"));
        assert!(!workflow.contains("cargo install tauri-cli --version"));
        if workflow_path != ".github/workflows/release-ios.yml" {
            assert!(workflow.contains("workflow_call:"));
            assert!(workflow.contains("source-integrity.mjs verify-tags"));
            assert!(workflow.contains("source-integrity.mjs verify-release-ref"));
            assert!(workflow.contains("QUALIFY_RELEASE_REF"));
            assert!(
                workflow.contains("permissions:\n  contents: read")
                    || workflow.contains("permissions:\n  actions: read\n  contents: read")
            );
            assert!(!workflow.contains("uses: softprops/action-gh-release@"));
            assert!(!workflow.contains("publish_github_release"));
            assert!(!workflow.contains("PUBLISH_GITHUB_RELEASE"));
            assert!(!workflow.contains("push:\n    tags:"));
        }
        assert!(!workflow.contains("Public Channels beta:"));
    }

    for (workflow_path, concurrency_group, flat_artifact_upload) in [
        (
            ".github/workflows/release-android.yml",
            "group: release-android-${{ inputs.release_tag || github.ref }}",
            "name: ratspeak-android\n          path: Ratspeak/dist/android/*",
        ),
        (
            ".github/workflows/release-desktop.yml",
            "group: release-linux-${{ inputs.release_tag || github.ref }}",
            "name: ratspeak-linux\n          path: Ratspeak/dist/linux/*",
        ),
        (
            ".github/workflows/release-macos.yml",
            "group: release-macos-${{ inputs.release_tag || github.ref }}",
            "name: ratspeak-macos\n          path: Ratspeak/dist/macos/*",
        ),
        (
            ".github/workflows/release-windows.yml",
            "group: release-windows-${{ inputs.release_tag || github.ref }}",
            "name: ratspeak-windows\n          path: Ratspeak/dist/windows/*",
        ),
    ] {
        let workflow = read_source(root.join(workflow_path)).expect("release workflow");
        assert!(
            workflow.contains(concurrency_group),
            "{workflow_path} must not share a reusable-workflow concurrency group"
        );
        assert!(
            workflow.contains(flat_artifact_upload),
            "{workflow_path} must upload one flat public-artifact directory"
        );
    }

    let release_notes =
        read_source(root.join("release/release-notes.md")).expect("shared release notes");
    let changelog = read_source(root.join("CHANGELOG.md")).expect("changelog");
    for fragment in release_note_fragments {
        assert!(
            release_notes.contains(fragment),
            "shared release notes are missing approved copy: {fragment}"
        );
        assert!(
            changelog.contains(fragment),
            "changelog is missing approved release copy: {fragment}"
        );
    }

    let orchestrator =
        read_source(root.join(".github/workflows/release.yml")).expect("release orchestrator");
    assert!(!orchestrator.contains("push:\n    tags:\n      - \"v*\""));
    assert!(orchestrator.contains(
        "qualification_run_id:\n        description: \"Successful final pre-tag qualification run to promote.\""
    ));
    assert!(orchestrator.contains(
        "integration_tag_run_id:\n        description: \"Successful post-qualification sibling-tag verification run.\""
    ));
    assert_eq!(
        orchestrator
            .matches("uses: softprops/action-gh-release@")
            .count(),
        1
    );
    assert!(orchestrator.contains("body_path: Ratspeak/release/release-notes.md"));
    assert!(orchestrator.contains("scripts/release/verify-release-artifacts.mjs"));
    assert!(orchestrator.contains("name: Promote, verify, and publish complete release"));
    assert!(orchestrator.contains("name: Require successful final pre-tag qualification"));
    assert!(orchestrator.contains("name: Require successful pre-product-tag sibling verification"));
    assert!(orchestrator.contains("actions/workflows/verify-integration-tags.yml"));
    assert!(orchestrator.contains("test \"$head_sha\" = \"$SOURCE_SHA\""));
    assert!(orchestrator.contains("name: ratspeak-release-qualification"));
    assert!(orchestrator.contains("run-id: ${{ inputs.qualification_run_id }}"));
    assert!(orchestrator.contains(
        "verify-release-artifacts.mjs ../release-assets \"$RELEASE_TAG\" --qualification"
    ));
    assert!(orchestrator.contains("name: Bind qualified source BOMs to the immutable tag"));
    assert!(orchestrator.contains(".product.ref = $release_tag"));
    assert!(orchestrator.contains("name: Require successful ordinary CI on the exact source"));
    assert!(orchestrator.contains("source-integrity.mjs verify-release-source"));
    assert!(orchestrator.contains("source-integrity.mjs verify-tags"));
    assert!(orchestrator.contains("WORKFLOW_REF: ${{ github.ref }}"));
    assert!(orchestrator.contains("refs/tags/$RELEASE_TAG"));
    assert!(orchestrator.contains("actions/workflows/ci.yml/runs"));
    assert!(orchestrator.contains("-f head_sha=\"$SOURCE_SHA\""));
    assert!(orchestrator.contains("-f event=push"));
    assert!(orchestrator.contains("-f status=success"));
    assert!(orchestrator.contains("contents: write"));
    assert!(!orchestrator.contains("uses: ./.github/workflows/release-android.yml"));
    assert!(!orchestrator.contains("uses: ./.github/workflows/release-macos.yml"));
    assert!(orchestrator.contains(
        "prerelease:\n        description: \"Mark the final GitHub Release as a prerelease.\"\n        required: true\n        default: false\n        type: boolean"
    ));
    assert!(orchestrator.contains("prerelease: ${{ inputs.prerelease }}"));
    assert!(orchestrator.contains("name: Upload one complete draft GitHub Release"));
    assert!(orchestrator.contains("name: Refuse to mutate an existing public release"));
    assert!(orchestrator.contains("draft: true"));
    assert!(orchestrator.contains("Accept: application/octet-stream"));
    assert!(orchestrator.contains("remote-release-assets"));
    assert!(!orchestrator.contains("releases/tags/$RELEASE_TAG"));
    assert!(orchestrator.matches("releases?per_page=100").count() >= 3);
    assert!(orchestrator.contains("name: Publish verified normal release"));
    assert!(orchestrator.contains("-X PATCH"));
    assert!(orchestrator.contains("-F draft=false"));
    assert!(!orchestrator.contains("draft: false"));

    let qualifier = read_source(root.join(".github/workflows/qualify-release.yml"))
        .expect("pre-tag release qualifier");
    assert!(qualifier.contains("name: Release qualification"));
    assert!(qualifier.contains("description: \"Exact untagged candidate commit to qualify.\""));
    assert!(qualifier.contains("Pre-tag qualification requires $release_tag to be absent"));
    assert!(qualifier.contains("source-integrity.mjs verify-release-source"));
    assert!(qualifier.contains("WORKFLOW_SHA: ${{ github.sha }}"));
    assert!(qualifier.contains("workflow $WORKFLOW_SHA, candidate $source_sha"));
    assert!(
        qualifier.contains("git ls-remote --exit-code --tags origin \"refs/tags/$release_tag\"")
    );
    assert!(qualifier.contains("name: Require successful ordinary CI on the exact source"));
    assert!(qualifier.contains("upload_play: false"));
    assert!(qualifier.contains("notarize: true"));
    assert!(qualifier.contains("--qualification"));
    assert!(qualifier.contains("name: ratspeak-release-qualification"));
    assert!(qualifier.contains("recovery_run_id"));
    assert!(!qualifier.contains("uses: softprops/action-gh-release@"));
    assert!(!qualifier.contains("contents: write"));
    for workflow in [
        "release-desktop.yml",
        "release-windows.yml",
        "release-android.yml",
        "release-macos.yml",
    ] {
        assert!(
            qualifier.contains(&format!("uses: ./.github/workflows/{workflow}")),
            "release qualifier does not call {workflow}"
        );
    }

    let integration_verifier =
        read_source(root.join(".github/workflows/verify-integration-tags.yml"))
            .expect("pre-product-tag integration verifier");
    assert!(integration_verifier.contains("name: Verify integration tags"));
    assert!(
        integration_verifier
            .contains("description: \"Exact qualified untagged candidate commit.\"")
    );
    assert!(integration_verifier.contains(
        "description: \"Successful final pre-tag qualification run for this candidate.\""
    ));
    assert!(integration_verifier.contains("source-integrity.mjs verify-release-source"));
    assert!(integration_verifier.contains("source-integrity.mjs verify-tags"));
    assert!(integration_verifier.contains("actions/workflows/qualify-release.yml"));
    assert!(integration_verifier.contains("WORKFLOW_SHA: ${{ github.sha }}"));
    assert!(
        integration_verifier
            .contains("git ls-remote --exit-code --tags origin \"refs/tags/$release_tag\"")
    );
    assert!(integration_verifier.contains("test \"$head_sha\" = \"$source_sha\""));
    assert!(!integration_verifier.contains("contents: write"));

    let ios =
        read_source(root.join(".github/workflows/release-ios.yml")).expect("iOS release workflow");
    assert!(ios.contains(
        "description: \"Exact candidate commit to build; defaults to the selected dispatch ref.\""
    ));
    assert!(ios.contains("ref: ${{ inputs.source_ref || github.sha }}"));
    assert!(ios.contains(
        "description: \"Successful final pre-tag qualification run required for TestFlight.\""
    ));
    assert!(ios.contains(
        "description: \"Successful sibling-tag verification run required for TestFlight.\""
    ));
    assert!(ios.contains("name: Require exact successful qualification for TestFlight"));
    assert!(ios.contains("actions/workflows/qualify-release.yml"));
    assert!(ios.contains("actions/workflows/verify-integration-tags.yml"));
    assert!(ios.contains("name: Verify coordinated sibling tags for TestFlight"));
    assert!(ios.contains("test \"$head_sha\" = \"$source_sha\""));

    for workflow_path in [
        ".github/workflows/release-android.yml",
        ".github/workflows/release-desktop.yml",
    ] {
        let workflow = read_source(root.join(workflow_path)).expect("release workflow");
        assert!(workflow.contains(r#""$(basename "$artifact")""#));
    }
    // Qualification requires CI green on the exact commit, so release builds do not rerun its tests.
    for workflow_path in [
        ".github/workflows/release-desktop.yml",
        ".github/workflows/release-windows.yml",
        ".github/workflows/release-macos.yml",
    ] {
        let workflow = read_source(root.join(workflow_path)).expect("desktop release workflow");
        assert!(
            !workflow.contains("cargo test"),
            "{workflow_path} reruns tests CI already passed on the release commit"
        );
    }
    let ci = read_source(root.join(".github/workflows/ci.yml")).expect("CI workflow");
    let platform_test = ci
        .split("\n  platform-test:\n")
        .nth(1)
        .and_then(|job| job.split("\n\n  ").next())
        .expect("CI tests every desktop OS");
    for required in [
        "timeout-minutes: 90",
        "os: [ubuntu-24.04-arm, macos-latest, windows-latest]",
        "cargo test --workspace --features ratspeak-tauri/hardware --locked",
        "cargo test --manifest-path src-tauri/Cargo.toml --locked",
    ] {
        assert!(
            platform_test.contains(required),
            "CI platform-test is missing {required}"
        );
    }
    let windows =
        read_source(root.join(".github/workflows/release-windows.yml")).expect("Windows release");
    assert!(windows.contains("git config --global core.autocrlf false"));
    assert!(windows.contains(r#""$hash  $($_.Name)""#));
    assert!(!windows.contains("$hash  $path"));
    let macos =
        read_source(root.join(".github/workflows/release-macos.yml")).expect("macOS release");
    assert!(macos.contains("sudo xcode-select -s /Applications/Xcode_27.2.app"));
    assert!(macos.contains("runs-on: xcode-27"));
    assert!(macos.contains("scripts/release/notarize-macos-dmgs.sh"));
    assert!(macos.contains("scripts/release/finalize-macos-dmgs.sh"));
    assert!(macos.contains("NOTARY_WAIT_TIMEOUT: 30m"));
    assert!(macos.contains("ratspeak-macos-notarization-recovery"));
    assert!(macos.contains("recovery_run_id"));
    assert!(macos.contains("name: Reject unsupported post-tag recovery"));
    assert!(macos.contains("unset APPLE_ID"));
    assert!(!macos.contains("--skip-stapling"));
    let notarization_gate = read_source(root.join("scripts/release/notarize-macos-dmgs.sh"))
        .expect("bounded macOS notarization gate");
    for required in [
        "notarytool submit",
        "--no-wait",
        "notarytool wait",
        "--timeout",
        "submissions.tsv",
        "stapler staple",
        "stapler validate",
    ] {
        assert!(
            notarization_gate.contains(required),
            "macOS notarization gate is missing {required}"
        );
    }
    let macos_finalizer = read_source(root.join("scripts/release/finalize-macos-dmgs.sh"))
        .expect("macOS final artifact gate");
    assert!(macos_finalizer.contains(r#""$(basename "$artifact")""#));
    for required in [
        "verify-macos-dmg.sh",
        "codesign --verify",
        "stapler validate",
        "spctl -a",
        "assert-no-tauri-dev-url.sh",
    ] {
        assert!(
            macos_finalizer.contains(required),
            "macOS final artifact gate is missing {required}"
        );
    }
    let artifact_gate = read_source(root.join("scripts/release/verify-release-artifacts.mjs"))
        .expect("complete release artifact gate");
    assert!(artifact_gate.contains("release artifact set mismatch"));
    assert!(artifact_gate.contains("SHA-256 mismatch"));
    assert!(artifact_gate.contains("product commit drift"));
    assert!(artifact_gate.contains("component count drift"));
    let linux =
        read_source(root.join(".github/workflows/release-desktop.yml")).expect("Linux release");
    assert!(linux.contains(r#"test -n "$rpm""#));
    assert!(linux.contains(r#"test "$artifact_count" = "6""#));
    assert!(linux.contains("linux-${BOM_ARCH}-source-bom.json"));
    for gate in [
        "stage-appimage-runtime.sh",
        "verify-appimage-runtime.sh",
        "verify-linux-package-deps.sh",
    ] {
        assert!(linux.contains(gate), "Linux release is missing {gate}");
    }
    let desktop =
        read_source(root.join(".github/workflows/build-desktop.yml")).expect("desktop build");
    for gate in [
        "stage-appimage-runtime.sh",
        "verify-appimage-runtime.sh",
        "verify-linux-package-deps.sh",
    ] {
        assert!(desktop.contains(gate), "desktop build is missing {gate}");
    }
    for workflow in [&linux, &desktop] {
        for package in [
            "dpkg-dev",
            "squashfs-tools",
            "gstreamer1.0-plugins-base",
            "gstreamer1.0-plugins-good",
            "gstreamer1.0-alsa",
            "gstreamer1.0-gl",
        ] {
            assert!(
                workflow.contains(package),
                "AppImage builds must install {package}"
            );
        }
    }

    let ios =
        read_source(root.join(".github/workflows/release-ios.yml")).expect("iOS release workflow");
    assert!(ios.contains("sudo xcode-select -s /Applications/Xcode_27.2.app"));
    assert!(ios.contains("source-integrity.mjs github-outputs"));
    assert!(ios.contains("source-integrity.mjs verify-release-source"));
    assert!(ios.contains("source-integrity.mjs bom"));
    assert_eq!(ios.matches("Ratspeak-ios-source-bom.json").count(), 2);
    assert!(!ios.contains("RATSPEAK_RSRETICULUM_REF:"));
    assert!(!ios.contains("--build-number"));
    assert!(ios.contains("--export-method app-store-connect"));
    assert!(ios.contains("APPLE_TEAM_ID: ${{ vars.APPLE_TEAM_ID }}"));
    assert!(ios.contains("Normalize Tauri-generated iOS project"));
    assert!(ios.contains("git diff --exit-code -- \"$plist\""));
    for required in [
        "IOS_DISTRIBUTION_CERTIFICATE_BASE64",
        "IOS_DISTRIBUTION_CERTIFICATE_PASSWORD",
        "IOS_PROVISIONING_PROFILE_BASE64",
        "APPSTORE_API_PRIVATE_KEY",
        "APPLE_TEAM_ID",
        "APPSTORE_API_KEY_ID",
        "APPSTORE_ISSUER_ID",
    ] {
        assert!(ios.contains(required));
    }
    assert!(!ios.contains("PlistBuddy"));
    for release_gate in [
        "assert-apple-toolchain.sh",
        "assert-ios-project-metadata.sh",
        "assert-ios-signing-profile.sh",
        "assert-ios-bundle.sh simulator",
        "assert-ios-bundle.sh testflight",
        "assert-no-tauri-dev-url.sh",
    ] {
        assert!(
            ios.contains(release_gate),
            "missing iOS gate: {release_gate}"
        );
    }
    assert!(ios.contains("runs-on: xcode-27"));
    assert!(ios.contains("security set-key-partition-list"));
    assert!(ios.contains("$PROFILE_UUID.mobileprovision"));
    assert!(ios.contains("Remove temporary signing keychain"));

    let ios_project = read_source(root.join("src-tauri/gen/apple/project.yml"))
        .expect("iOS project specification");
    assert!(ios_project.contains("deploymentTarget:\n    iOS: 15.0"));
    assert!(ios_project.contains("path: ratspeak_iOS/PrivacyInfo.xcprivacy"));
    assert!(ios_project.contains("buildPhase: resources"));
    assert!(ios_project.contains("entitlements:"));
    assert!(ios_project.contains("path: ratspeak_iOS/ratspeak_iOS.entitlements"));
    assert!(ios_project.contains("com.apple.developer.networking.multicast: true"));
    assert!(!ios_project.contains("NSBonjourServices"));

    let ios_pbx = read_source(root.join("src-tauri/gen/apple/ratspeak.xcodeproj/project.pbxproj"))
        .expect("generated iOS project");
    assert!(ios_pbx.contains("PrivacyInfo.xcprivacy in Resources"));
    assert_eq!(
        ios_pbx
            .matches("CODE_SIGN_ENTITLEMENTS = ratspeak_iOS/ratspeak_iOS.entitlements;")
            .count(),
        2
    );

    let signing_profile_gate =
        read_source(root.join("scripts/release/assert-ios-signing-profile.sh"))
            .expect("iOS signing profile gate");
    let bundle_gate =
        read_source(root.join("scripts/release/assert-ios-bundle.sh")).expect("iOS bundle gate");
    for gate in [&signing_profile_gate, &bundle_gate] {
        assert!(gate.contains("com.apple.developer.networking.multicast"));
    }

    let health = read_source(root.join("dashboard/static/js/health.js")).expect("health js");
    assert!(!health.contains("Pending Apple approval"));
    let network_view =
        read_source(root.join("dashboard/static/js/network_view.js")).expect("network view");
    assert!(network_view.contains("'Multicast unavailable'"));
    let tauri_events =
        read_source(root.join("dashboard/static/js/tauri_events.js")).expect("tauri events js");
    assert!(tauri_events.contains("if (recoveredUnavailable) window._autoUnavailable = null;"));

    let app_cargo = read_source(root.join("src-tauri/Cargo.toml")).expect("app Cargo.toml");
    assert!(app_cargo.contains(r#"tauri = { version = "2", features = [] }"#));
    assert!(
        app_cargo.contains(r#"tauri = { version = "2", features = ["tray-icon", "devtools"] }"#)
    );

    let privacy_manifest =
        read_source(root.join("src-tauri/gen/apple/ratspeak_iOS/PrivacyInfo.xcprivacy"))
            .expect("iOS privacy manifest");
    assert!(privacy_manifest.contains("NSPrivacyTracking"));
    assert!(privacy_manifest.contains("NSPrivacyAccessedAPITypes"));
    assert!(privacy_manifest.contains("Public channel"));
}

#[test]
fn settings_information_architecture_groups_one_off_settings() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("index html");
    let settings_js =
        read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    let panel = |key: &str| {
        index
            .split(&format!(r#"id="panel-settings-{key}""#))
            .nth(1)
            .and_then(|tail| {
                tail.split(r#"<div class="settings-panel" id="panel-settings-"#)
                    .next()
            })
            .unwrap_or_else(|| panic!("{key} settings panel"))
    };

    // Nine sections, in order.
    let mut at = 0;
    for (key, title) in [
        ("general", "General"),
        ("appearance", "Appearance"),
        ("notifications", "Notifications"),
        ("privacy", "Privacy and blocking"),
        ("network", "Network"),
        ("offline-inbox", "Offline Inbox"),
        ("storage", "Storage"),
        ("developer", "Developer"),
        ("about", "About"),
    ] {
        let nav =
            format!(r#"data-settings-panel="panel-settings-{key}" data-settings-title="{title}""#);
        let found = index.find(&nav).unwrap_or_else(|| panic!("{key}"));
        assert!(at < found, "{key} keeps its place");
        at = found;
    }
    for gone in ["channels", "identity", "system", "blocked"] {
        assert!(
            !index.contains(&format!(r#"id="panel-settings-{gone}""#)),
            "{gone}"
        );
    }
    assert!(!index.contains("system-data-tip"), "the Tip box is gone");

    // General: Identity opens its page; messages; Channel hosting; this device or the window.
    let general = panel("general");
    for id in [
        "settings-open-identity",
        "lxmf-keep-trying-toggle",
        "lxmf-limit-1mb-toggle",
        "settings-paper-messages-toggle",
        "settings-channel-hosting-toggle",
        "haptics-enabled-toggle",
        "settings-close-button-seg",
        "settings-window-decorations-seg",
    ] {
        assert!(general.contains(&format!(r#"id="{id}""#)), "{id}");
    }
    // Appearance moved out of General.
    let appearance = panel("appearance");
    for id in [
        "theme-family-grid",
        "theme-toggle",
        "settings-text-scale-tiles",
    ] {
        assert!(appearance.contains(&format!(r#"id="{id}""#)), "{id}");
    }
    // Notifications: alerts, previews, and Android's battery access.
    let notifications = panel("notifications");
    for id in [
        "settings-row-notifications",
        "settings-notification-action",
        "notification-preview-select",
        "settings-row-keep-connected",
    ] {
        assert!(notifications.contains(&format!(r#"id="{id}""#)), "{id}");
    }
    // Blocking moved here from General.
    let privacy = panel("privacy");
    for id in [
        "settings-blocked-count",
        "settings-hide-known-spam-peers-toggle",
        "settings-activity-identity-protection-toggle",
        "announce-ratspeak-usage-toggle",
        "settings-trusted-links-btn",
    ] {
        assert!(privacy.contains(&format!(r#"id="{id}""#)), "{id}");
    }
    // Network: announces and relaying, then one restart notice over Discovery, stamps, and links.
    let network = panel("network");
    let relay = network.find(r#"id="transport-mode-seg""#).expect("relay");
    let notice = network
        .find("Changes below restart the network for a moment.")
        .expect("restart notice");
    let discovery = network
        .find(r#"id="discovery-settings-body""#)
        .expect("discovery");
    let stamps = network.find(r#"id="stamp-settings-body""#).expect("stamps");
    let links = network.find(r#"id="link-settings-body""#).expect("links");
    assert!(relay < notice && notice < discovery && discovery < stamps && stamps < links);
    assert_eq!(
        network.matches(r#"class="ui-notice "#).count(),
        1,
        "one restart notice"
    );
    assert!(network.contains(r#"<span class="ui-prop-label">Relay for other devices</span>"#));
    assert!(network.contains(r#"<span class="ui-prop-label">Auto-announce</span>"#));
    assert!(network.contains(r#"id="ns-autojoin-row" hidden"#));
    assert!(network.contains(r#"id="ns-unknown-impl-row" hidden"#));
    assert!(network.contains(r#"id="ns-accept-row" hidden"#));
    assert!(network.contains(r#"id="ns-trusted-btn" hidden"#));
    assert!(
        network.contains("When off, joins only Reticulum 1.5.7+ and rsReticulum 1.5.0+ servers.")
    );
    assert!(
        !network.contains("network-ownership-settings"),
        "ownership moved to Developer"
    );
    // The rest.
    assert!(panel("offline-inbox").contains(r#"id="settings-propagation-status""#));
    let storage = panel("storage");
    for id in [
        "settings-clear-paths",
        "settings-clear-announces",
        "settings-clear-messages",
        "settings-clear-contacts",
        "settings-reset-database",
        "settings-factory-reset",
    ] {
        assert!(storage.contains(&format!(r#"id="{id}""#)), "{id}");
    }
    let developer = panel("developer");
    assert!(developer.contains(r#"id="settings-developer-mode-toggle""#));
    assert!(developer.contains(">Reticulum on this device</h3>"));
    let about = panel("about");
    assert!(about.contains(r#"src="/static/assets/app-icon.png""#));
    assert!(about.contains(r#"data-external-url="https://github.com/ratspeak""#));
    assert!(!index.contains("reticulum.network"));

    assert!(
        settings_js
            .contains("var _notifRow = document.getElementById('settings-row-notifications');")
    );
    assert!(settings_js.contains("window.RatspeakAndroid.batteryOptimizationStatus()"));
    assert!(settings_js.contains("requestBatteryOptimizationExemption()"));
    assert!(settings_js.contains("rs-notification-permission-changed"));
    assert!(settings_js.contains("openIdentityStatusEditor()"));
    assert!(settings_js.contains("clearStatusBtn.textContent = 'Clear status';"));
    assert!(
        settings_js.contains(
            "clearStatusBtn.addEventListener('click', function() { submitStatus(''); });"
        )
    );
    assert!(settings_js.contains("var saveLabel = initialStatus ? 'Save changes' : 'Set status';"));
    assert!(
        settings_js
            .contains("setActiveProfileStatus(savedStatus === null ? nextStatus : savedStatus);")
    );
}

#[test]
fn mobile_settings_use_section_drilldown_instead_of_stacked_panels() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("index html");
    let settings_js =
        read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    let nav_js = read_source(root.join("dashboard/static/js/nav.js")).expect("nav js");
    let views_css = read_source(root.join("dashboard/static/css/10-views.css")).expect("views css");
    let responsive_css =
        read_source(root.join("dashboard/static/css/13-responsive.css")).expect("responsive css");

    // Desktop: kit sidebar items with a one-line description; phone: grouped chevron rows.
    assert!(index.contains(r#"class="settings-nav ui-desk-only" id="settings-section-nav""#));
    assert!(index.contains(r#"class="settings-index ui-phone-only""#));
    assert!(index.contains(
        "<span class=\"lbl\">General<small>Sending, channels, and this window</small></span>"
    ));
    assert!(index.contains("id=\"settings-mobile-back-btn\""));
    assert!(index.contains("id=\"settings-mobile-detail-title\""));
    assert!(!index.contains("settings-mobile-detail-eyebrow"));
    for duplicated_title in [
        r#"<div class="panel-header">General</div>"#,
        r#"<div class="panel-header">Channels</div>"#,
        r#"<div class="panel-header">Identity</div>"#,
        r#"<div class="panel-header">Privacy</div>"#,
        r#"<div class="panel-header">Network</div>"#,
        r#"<div class="panel-header">System</div>"#,
    ] {
        assert!(
            !index.contains(duplicated_title),
            "settings detail should not repeat its page title: {duplicated_title}"
        );
    }
    assert!(!index.contains("settings-relay-dot"));
    assert!(settings_js.contains("function _settingsMobileModeActive()"));
    assert!(settings_js.contains("showMobileDetail: _settingsMobileModeActive()"));
    assert!(settings_js.contains("function showSettingsMobileSectionIndex(opts)"));
    assert!(settings_js.contains("function isSettingsMobileDetailActive()"));
    assert!(settings_js.contains("settings-mobile-detail-active"));
    assert!(nav_js.contains("function _viewDetailSwipeActive()"));
    assert!(nav_js.contains("function initViewDetailSwipeBack()"));
    assert!(nav_js.contains("if (_viewDetailSwipeActive()) return true;"));
    assert!(nav_js.contains("RS.viewStack.depth() > 1) return true;"));
    assert!(nav_js.contains("showSettingsMobileSectionIndex();"));
    assert!(nav_js.contains("initViewDetailSwipeBack();"));
    // The detail opens over the sections on a phone, through the kit split.
    assert!(settings_js.contains("detail.classList.toggle('is-open', open);"));
    assert!(settings_js.contains("pane.classList.toggle('is-covered', open);"));
    let _ = (views_css, responsive_css);
}

#[test]
fn settings_developer_and_storage_panels() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("index html");
    let settings_js =
        read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");

    assert!(index.contains(
        r#"data-settings-panel="panel-settings-developer" data-settings-title="Developer""#
    ));
    assert!(
        index.contains(
            r#"data-settings-panel="panel-settings-storage" data-settings-title="Storage""#
        )
    );
    assert!(index.contains(
        r#"<input type="checkbox" role="switch" id="settings-developer-mode-toggle" aria-labelledby="settings-developer-mode-toggle-label" aria-describedby="settings-developer-mode-toggle-desc">"#
    ));
    // Storage: caches, then deletes as error-tone rows, then the reset on its own.
    let storage = index
        .split(r#"id="panel-settings-storage""#)
        .nth(1)
        .and_then(|tail| tail.split(r#"id="panel-settings-developer""#).next())
        .expect("storage panel");
    let caches = storage.find(">Caches</h3>").unwrap();
    let delete = storage.find(">Delete data</h3>").unwrap();
    let reset = storage.find(">Start over</h3>").unwrap();
    assert!(caches < delete && delete < reset);
    assert_eq!(storage.matches("ui-prop ui-prop--danger").count(), 4);
    assert!(storage.contains("Deleted data can’t be brought back."));
    assert!(
        !index.contains("system-subsection"),
        "no collapsible reset cards"
    );

    assert!(settings_js.contains("function initDeveloperModeToggle()"));
    assert!(settings_js.contains("initDeveloperModeToggle();"));
    assert!(settings_js.contains("var _settingsDeveloperModeStorageKey"));
    assert!(settings_js.contains("function readDeveloperModePreference()"));
    assert!(settings_js.contains("function setDeveloperModeEnabled(enabled)"));
    assert!(settings_js.contains("window.ratspeakDeveloperModeEnabled = function()"));
    assert!(settings_js.contains("ratspeak-developer-mode-changed"));
    assert!(settings_js.contains("setDeveloperModeEnabled(!!toggle.checked);"));
    assert!(!settings_js.contains("Developer mode is coming soon."));
    // Durable store is SQLite (see developer_mode_persists_in_sqlite_not_only_localstorage).
    assert!(settings_js.contains("RS.invoke('set_developer_mode'"));
    // Deletes confirm in a dialog; the reset confirms twice.
    assert!(settings_js.contains("function deleteWithConfirm("));
    assert!(settings_js.contains("title: 'Reset Ratspeak?'"));
    assert!(settings_js.contains("title: 'Delete everything?'"));
}

#[test]
fn settings_values_read_in_sentence_case() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    let settings = read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    let propagation =
        read_source(root.join("dashboard/static/js/propagation.js")).expect("propagation js");
    let network_settings = read_source(root.join("dashboard/static/js/network_settings.js"))
        .expect("network settings");

    // Switches for on and off, segmented controls for three-way choices, and values in sentence case.
    assert!(!index.contains("settings-radio-group"));
    assert!(!index.contains("selector-badge settings-state-value"));
    assert!(index.contains(
        r#"<button type="button" role="radio" aria-checked="true" data-value="auto">Automatic</button>"#
    ));
    assert!(settings.contains("0: 'Never',"));
    assert!(settings.contains("1800: '30 minutes',"));
    assert!(!settings.contains("label: 'OFF'"));
    assert!(propagation.contains("? ('Cost ' + cost) : 'Off'"));
    assert!(
        network_settings
            .contains("{ label: 'Off', value: 0, hint: 'Only connect to servers you add.' },")
    );
}

#[test]
fn mobile_primary_lists_share_readable_row_scale() {
    let root = repo_root();
    let responsive_css =
        read_source(root.join("dashboard/static/css/13-responsive.css")).expect("responsive css");

    assert!(responsive_css.contains("--mobile-list-avatar-size: 44px;"));
    assert!(responsive_css.contains("--mobile-list-min-height: 58px;"));
    assert!(responsive_css.contains("--mobile-list-title-size: var(--text-base);"));
    assert!(responsive_css.contains("--mobile-list-detail-size: var(--text-sm);"));
    assert!(responsive_css.contains("--mobile-list-meta-size: var(--text-xs);"));
    // Conversation rows are kit rows (ui-row), which carry their own touch scale.
    assert!(!responsive_css.contains(".conv-row,"));
    // Network's rows are kit rows too; the old connection rows and pulse strip are gone.
    assert!(!responsive_css.contains(".conn-iface-name"));
    assert!(!responsive_css.contains(".pulse-announce-btn"));
    assert!(
        !responsive_css.contains(".games-session-"),
        "Games rows are kit rows with their own touch sizes"
    );
    // Messages scrolls on the kit's rule: no drawn scrollbar on a phone.
    let index = read_source(root.join("dashboard/index.html")).expect("index html");
    assert!(index.contains("class=\"lxmf-messages ui-scroll\" id=\"lxmf-messages\""));
    assert!(index.contains("<div class=\"ui-pane-scroll\" id=\"msg-pane-scroll\">"));
    assert!(
        !responsive_css.contains("#bottom-sheet .bottom-sheet-item"),
        "More is a kit menu sheet"
    );
    assert!(responsive_css.contains("--mobile-list-avatar-size: 42px;"));
}

#[test]
fn network_interface_sections_scroll_without_compressing_rows() {
    let root = repo_root();
    let css = read_source(root.join("dashboard/static/css/10-network-settings.css"))
        .expect("network css");
    // The screen never scrolls as a whole: the side panel and, on a phone, the page scroll inside.
    assert!(css.contains("#view-network { padding: 0; overflow: hidden; }"));
    assert!(css.contains(
        "#view-network > .network-layout { display: flex; flex-direction: column; height: 100%; min-height: 0; padding: 0; gap: 0; }"
    ));
    assert!(css.contains(".netmap-insp-scroll { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain;"));
    assert!(
        css.contains(".netmap-root > .netmap-scroll { flex: 1; min-height: 0; overflow-y: auto; }")
    );
    assert!(css.contains(".netmap-insp-head {"));
    let views_css = read_source(root.join("dashboard/static/css/10-views.css")).expect("views css");
    assert!(
        !views_css.contains(".conn-section"),
        "the old connection sections are gone"
    );
}

#[test]
fn mobile_peers_toolbar_uses_search_plus_icon_sort_only() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("index html");
    let responsive_css =
        read_source(root.join("dashboard/static/css/13-responsive.css")).expect("responsive css");
    let peers_js = read_source(root.join("dashboard/static/js/peers.js")).expect("peers js");
    let lxmf_js = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    let settings_js =
        read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");

    assert!(!index.contains("id=\"peers-filter-pills\""));
    assert!(!index.contains("data-filter=\"reachable\""));
    assert!(!peers_js.contains("peersFilter"));
    assert!(index.contains(r#"<div class="ui-search" role="search">"#));
    assert!(index.contains(r#"id="peers-search" placeholder="Search peers""#));
    let bottom_bar = index
        .split("<nav class=\"ui-tabbar shell-tabbar\" id=\"bottom-bar\"")
        .nth(1)
        .expect("bottom navigation")
        .split("</nav>")
        .next()
        .unwrap();
    // Icon-only tabs named by aria-label.
    assert!(!bottom_bar.contains("<span>Peers</span>"));
    assert!(!bottom_bar.contains("<span>Messages</span>"));
    assert!(!bottom_bar.contains("<span>More</span>"));
    for label in ["Peers", "Messages", "Channels", "More"] {
        assert!(bottom_bar.contains(&format!("aria-label=\"{label}\"")));
    }
    let ui_css =
        read_source(root.join("dashboard/static/css/07-ui-components.css")).expect("kit css");
    assert!(ui_css.contains("height: calc(62px + var(--sab, 0px));"));
    assert!(ui_css.contains(".ui-tab .ui-ico { width: 24px; height: 24px;"));
    assert!(responsive_css.contains("padding-bottom: calc(62px + var(--sab));"));

    // No phone header: each view names itself; you are at the top of More.
    assert!(
        !index.contains("id=\"header-mobile-hash\"") && !index.contains("header-mobile-avatar")
    );
    assert!(!responsive_css.contains(".header-mobile-avatar"));
    assert!(!lxmf_js.contains("header-mobile") && !settings_js.contains("header-mobile"));
}

#[test]
fn contact_detail_sheet_centers_identity_and_separates_primary_actions() {
    let root = repo_root();
    let details =
        read_source(root.join("dashboard/static/js/peer_details.js")).expect("peer details js");
    let detail = details
        .split("function personDetailHtml(model, kind, idPrefix)")
        .nth(1)
        .and_then(|tail| tail.split("\nfunction wirePersonActions(").next())
        .expect("person detail");
    // Header (name, heard line, Message and Call), then the facts, then identity and the relationship actions.
    let head = detail
        .find("personActionsHtml(model, idPrefix, false)")
        .expect("actions");
    let facts = detail
        .find("personFactsHtml(model, idPrefix)")
        .expect("facts");
    let identity = detail
        .find("personIdentityHtml(model, idPrefix)")
        .expect("identity");
    let relation = detail
        .find("personRelationHtml(model)")
        .expect("relationship actions");
    assert!(head < facts && facts < identity && identity < relation);
    assert!(details.contains("'Message</button>'"));
    assert!(details.contains("ui-btn ui-btn--primary ui-btn--pair"));
    let person_start = details
        .find("function personFactsHtml")
        .expect("facts builder");
    let person_end = details
        .find("// ---------------------------------------------------------------- legacy helpers")
        .expect("legacy helpers");
    assert!(
        !details[person_start..person_end].contains("Trust"),
        "the Trust row is gone from the person views"
    );

    let views_css = read_source(root.join("dashboard/static/css/10-views.css")).expect("views css");
    assert!(views_css.contains(".person-danger { display: flex; flex-direction: column;"));
    assert!(views_css.contains(".person-sheet-head"));
}

#[test]
fn mobile_peers_rows_are_larger_and_open_the_person_sheet() {
    let root = repo_root();
    let peers = read_source(root.join("dashboard/static/js/peers.js")).expect("peers js");
    // Row, caption, and note heights are measured from the kit components per width and text size.
    assert!(peers.contains("function _measurePeerRowHeights(compact, body)"));
    assert!(
        peers.contains("var key = (compact ? 'compact' : 'wide') + '|' + rootSize + '|' + width;")
    );
    assert!(peers.contains("RS.kit.avatar(c.hash, 'compact'"));
    assert!(peers.contains("window.addEventListener('ratspeak-text-scale-changed'"));
    // A height-only resize (the Android keyboard) re-renders the visible window only.
    assert!(peers.contains("var relayoutPeers = watchViewLayout('peers', _invalidatePeerRowMetrics, function() {\n            scheduleRenderPeersList(true);"));
    // A phone opens the person sheet, as Contacts does.
    assert!(peers.contains("openPersonSheet(hash, 'peer');"));
    let details =
        read_source(root.join("dashboard/static/js/peer_details.js")).expect("peer details js");
    assert!(details.contains("function openPersonSheet(hash, kind)"));
    assert!(details.contains("className: 'person-sheet',"));

    let ui_css =
        read_source(root.join("dashboard/static/css/07-ui-components.css")).expect("ui css");
    assert!(ui_css.contains(
        "@media (max-width: 768px), (pointer: coarse) { .ui-avatar--compact { --s: 40px; } }"
    ));
}

#[test]
fn peers_avatars_are_circle_cropped_like_contacts() {
    let root = repo_root();
    let ui_css =
        read_source(root.join("dashboard/static/css/07-ui-components.css")).expect("ui css");
    assert!(ui_css.contains("width: var(--s); height: var(--s); border-radius: 50%; }"));
    assert!(ui_css.contains(
        ".ui-avatar > svg { display: block; width: 100%; height: 100%; border-radius: 50%; }"
    ));
    for file in ["peers.js", "contacts.js", "peer_details.js"] {
        let source = read_source(root.join("dashboard/static/js").join(file)).expect(file);
        assert!(
            source.contains("RS.kit.avatar("),
            "{file} must use the kit avatar"
        );
    }
}

#[test]
fn identity_avatars_are_circle_cropped_everywhere() {
    let root = repo_root();
    // The identicon lives with the shared ui-* helpers.
    let identicon_js = read_source(root.join("dashboard/static/js/ui_kit.js")).expect("ui kit js");
    let views_css = read_source(root.join("dashboard/static/css/10-views.css")).expect("views css");
    let responsive_css =
        read_source(root.join("dashboard/static/css/13-responsive.css")).expect("responsive css");

    assert!(identicon_js.contains("function identityAvatar(hashValue, size)"));
    assert!(
        !identicon_js.contains("<clipPath id="),
        "cached avatar SVGs must not reuse DOM clip-path ids"
    );
    assert!(identicon_js.contains("clip-path:circle(50% at 50% 50%)"));
    assert!(identicon_js.contains("<circle cx=\""));
    let identity_js =
        read_source(root.join("dashboard/static/js/identity.js")).expect("identity js");
    assert!(identity_js.contains("RS.kit.avatar(address, 'row')"));
    assert!(identity_js.contains("RS.kit.avatar(ident.lxmf_hash || ident.hash, 64)"));
    assert!(views_css.contains(
        ".identity-summary-avatar {\n    flex-shrink: 0;\n    border-radius: var(--radius-full);"
    ));
    let _ = responsive_css;
}

#[test]
fn lxmf_conversation_rows_use_peer_display_names_when_available() {
    let lxmf = read_source(repo_root().join("dashboard/static/js/lxmf.js")).expect("lxmf js");

    assert!(lxmf.contains("function _conversationNameInfo(hash, payloadName, isContact)"));
    assert!(lxmf.contains("function _conversationPayloadForHash(hash)"));
    assert!(lxmf.contains("var announceName = _lookupAnnounceName(hash);"));
    assert!(lxmf.contains("return { name: _hashFallbackName(hash), isHash: true };"));
    assert!(lxmf.contains("PeersCache.subscribe(function()"));
    assert!(lxmf.contains("_refreshRenderedConversationNames();"));
    assert!(lxmf.contains("renderVoiceUi();"));
    assert!(lxmf.contains("var payload = _conversationPayloadForHash(hash);"));
    assert!(lxmf.contains("_conversationNameInfo(c.hash, c.display_name, c.is_contact);"));
    assert!(lxmf.contains("_conversationNameInfo(lxmfActiveContact, null, false);"));
    assert!(lxmf.contains("function _refreshRenderedConversationNames()"));
    assert!(lxmf.contains("if (titleEl.innerHTML !== html) titleEl.innerHTML = html;"));
    assert!(lxmf.contains(
        "'<span class=\"msg-title-hash\" title=\"' + escapeHtml(RS.kit.hash.text(hash, 'full'))"
    ));

    let render_start = lxmf
        .find("function _renderConversationsFromCache(convos)")
        .expect("conversation renderer");
    let render_tail = &lxmf[render_start..];
    let render_end = render_tail
        .find("\n// Home: the header actions")
        .expect("conversation renderer end");
    let render_fn = &render_tail[..render_end];
    assert!(
        !render_fn.contains("c.display_name || (c.is_contact ? 'Anonymous'"),
        "conversation list must not bypass peer display-name lookup"
    );
}

#[test]
fn cache_clear_buttons_clear_reticulum_db_and_frontend_caches() {
    let root = repo_root();
    let system =
        read_source(root.join("crates/ratspeak-tauri/src/commands/system.rs")).expect("system rs");
    let db = read_source(root.join("crates/ratspeak-db/src/db.rs")).expect("db rs");
    let events =
        read_source(root.join("dashboard/static/js/tauri_events.js")).expect("tauri events");
    let peers_cache =
        read_source(root.join("dashboard/static/js/peers_cache.js")).expect("peers cache");
    let settings = read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");

    assert!(system.contains("TransportQuery::DropPathTable"));
    assert!(system.contains("TransportQuery::DropRecentAnnounces"));
    assert!(system.contains("clear_discovered_identity_activity"));
    assert!(system.contains("emit_to_all(\"paths_cleared\""));
    assert!(system.contains("emit_to_all(\n        \"announces_cleared\""));
    assert!(db.contains("pub fn clear_discovered_identity_activity"));
    assert!(db.contains("DELETE FROM identity_activity AS ia"));
    assert!(db.contains("NOT EXISTS (\n                 SELECT 1 FROM contacts"));
    assert!(events.contains("RS.listen('paths_cleared'"));
    assert!(events.contains("RS.listen('announces_cleared'"));
    assert!(events.contains("announceCache = [];"));
    assert!(events.contains("RS.invoke('api_get_peers_snapshot')"));
    assert!(peers_cache.contains("function replace(rows)"));
    assert!(settings.contains("'api_clear_paths', 'Routes cleared'"));
    assert!(!settings.contains("Hub node restarting"));
}

#[test]
fn contacts_tab_is_first_class_on_desktop_and_shows_full_addresses() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("index html");
    assert!(index.contains(r##"class="ui-nav-item" data-view="contacts" href="#contacts""##));
    // The sidebar is three groups: with people, who is there, and this device.
    let sidebar_end = index
        .find(r#"id="sidebar-identity""#)
        .expect("sidebar identity");
    let sidebar = &index[..sidebar_end];
    let mut order = Vec::new();
    // The last piece is the "you" row, cut before its data-view.
    for piece in sidebar.split("<a class=\"ui-nav-item\"").skip(1) {
        let view = piece
            .split("data-view=\"")
            .nth(1)
            .and_then(|rest| rest.split('"').next())
            .expect("nav item view");
        order.push(view);
        if piece.contains(r#"class="ui-sidebar-sep""#) {
            order.push("|");
        }
    }
    assert_eq!(
        order,
        [
            "dashboard",
            "message",
            "channels",
            "games",
            "|",
            "contacts",
            "peers",
            "|",
            "network",
            "activity",
            "identity",
            "settings"
        ]
    );
    assert!(index.contains(r#"<h2 class="ui-pane-title" id="contacts-title">Contacts</h2>"#));
    assert!(index.contains(r#"id="contacts-count""#));
    assert!(index.contains(r#"id="contacts-add-btn" aria-label="Add contact""#));
    assert!(index.contains(r#"<section class="ui-detail" id="contacts-detail""#));
    assert!(
        !index.contains(r#"id="contacts-add-fab""#),
        "Add moved from the floating button to the header"
    );
    assert!(!index.contains(r#"id="dashboard-contacts-search""#));

    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    assert!(lxmf.contains("function normalizeContactRecord(c)"));
    assert!(lxmf.contains("var hash = c.hash || c.dest_hash || '';"));
    assert!(lxmf.contains("lxmfContacts = normalizeContactList(data);"));
    assert!(!lxmf.contains("dashboard-contacts-search"));
    assert!(!lxmf.contains("function renderStandaloneContactList()"));

    let contacts = read_source(root.join("dashboard/static/js/contacts.js")).expect("contacts js");
    let start = contacts
        .find("function renderStandaloneContactList()")
        .expect("contacts renderer");
    let renderer = &contacts[start..];
    // C4: the first contact is selected on desktop; rows show short addresses, the detail the full one.
    assert!(renderer.contains("if (!known) contactsSelectedHash = groups[0].items[0].hash;"));
    assert!(contacts.contains("escapeHtml(RS.kit.hash.short(c.hash))"));
    assert!(contacts.contains("function openContactAddOptions(trigger)"));
    assert!(contacts.contains("function openAddContactDialog(opts)"));
    let details =
        read_source(root.join("dashboard/static/js/peer_details.js")).expect("peer details js");
    assert!(
        details.contains("RS.kit.hash.copy(model.hash, { form: 'full', noun: 'LXMF address' })")
    );
}

#[test]
fn contact_card_qr_flow_exports_public_key_and_imports_known_identity() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("index html");
    let identity = read_source(root.join("dashboard/static/js/identity.js")).expect("identity js");
    let settings = read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    let contact_card_js =
        read_source(root.join("dashboard/static/js/contact_card.js")).expect("contact card js");
    let js_qr = read_source(root.join("dashboard/static/js/vendor/jsQR.js")).expect("jsQR vendor");
    let js_qr_license = read_source(root.join("dashboard/static/js/vendor/jsQR.LICENSE.txt"))
        .expect("jsQR license");
    let views_css = read_source(root.join("dashboard/static/css/10-views.css")).expect("views css");
    let responsive_css =
        read_source(root.join("dashboard/static/css/13-responsive.css")).expect("responsive css");
    let android_main = read_source(
        root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt"),
    )
    .expect("android main activity");
    let tauri_build = read_source(root.join("src-tauri/build.rs")).expect("tauri build script");
    let contact_card_rs =
        read_source(root.join("crates/ratspeak-tauri/src/commands/contact_card.rs"))
            .expect("contact card command");
    let lib = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri lib");
    let db = read_source(root.join("crates/ratspeak-db/src/db.rs")).expect("db");

    assert!(index.contains(r#"/static/js/contact_card.js"#));
    let js_qr_script = index
        .find(r#"/static/js/vendor/jsQR.js"#)
        .expect("jsQR script is loaded");
    let contact_card_script = index
        .find(r#"/static/js/contact_card.js"#)
        .expect("contact card script is loaded");
    assert!(
        js_qr_script < contact_card_script,
        "QR decoder must load before contact card scanner"
    );
    assert!(js_qr.contains("root[\"jsQR\"] = factory();"));
    assert!(js_qr_license.contains("Apache License"));
    assert!(identity.contains("Share contact card"));
    assert!(identity.contains("openIdentityShareScreen(ident.hash)"));
    assert!(settings.contains("function openActiveIdentityContactCard()"));
    assert!(settings.contains("openIdentityShareScreen(identityHash);"));
    // The phone header is gone: you and "Share your contact card" lead the More sheet.
    let nav = read_source(root.join("dashboard/static/js/nav.js")).expect("nav js");
    assert!(index.contains(
        "id=\"more-share-card\" aria-label=\"Share your contact card\" title=\"Share your contact card\""
    ));
    assert!(nav.contains(
        "if (typeof openActiveIdentityContactCard === 'function') openActiveIdentityContactCard();"
    ));
    assert!(!index.contains("header-mobile-identity") && !index.contains("header-identity-pill"));
    let contacts = read_source(root.join("dashboard/static/js/contacts.js")).expect("contacts js");
    assert!(contacts.contains("RS.kit.menu(trigger, { title: 'Add contact', items: items });"));

    assert!(contact_card_js.contains("BarcodeDetector"));
    assert!(contact_card_js.contains("RS.mediaPermissions.ensure({ camera: true })"));
    // WebKit (iOS, macOS, Linux) has no BarcodeDetector: the camera reads frames with jsQR,
    // rounded contact-card modules included, instead of falling back to Choose image.
    assert!(contact_card_js.contains("if (!available && typeof window.jsQR !== 'function') {"));
    assert!(contact_card_js.contains(
        "detector = available ? new BarcodeDetector({ formats: ['qr_code'] }) : jsQrFrameDetector();"
    ));
    assert!(contact_card_js.contains("decodeRoundedQr(frame.data, frame.width, frame.height);"));
    let mac_entitlements =
        read_source(root.join("src-tauri/Entitlements.plist")).expect("macOS entitlements");
    assert!(mac_entitlements.contains("<key>com.apple.security.device.camera</key>"));
    assert!(
        contact_card_js
            .contains("var previewCommand = options.previewCommand || 'api_preview_contact_card'")
    );
    assert!(contact_card_js.contains("RS.invoke(previewCommand, { payload: payload })"));
    assert!(contact_card_js.contains("RS.invoke('import_contact_card'"));
    assert!(contact_card_js.contains("window.RS.qr = {"));
    assert!(contact_card_js.contains("openScanner: openContactQrScanner"));
    assert!(contact_card_js.contains("renderQrCanvas(canvas, card.payload || '')"));
    let share_start = contact_card_js
        .find("function showIdentityShareScreen(identityHash)")
        .expect("identity share flow");
    let share_end = contact_card_js[share_start..]
        .find("function showScannedCardPreview")
        .map(|offset| share_start + offset)
        .expect("identity share flow end");
    let share_flow = &contact_card_js[share_start..share_end];
    assert!(share_flow.contains("Making your card\\u2026"));
    assert!(share_flow.contains("built.dialog.setAttribute('aria-busy', 'true')"));
    assert!(share_flow.contains("window.requestAnimationFrame"));
    assert!(share_flow.contains("data-format=\"legacy\">Other apps</button>"));
    let share_sheet_pos = share_flow
        .find("RS.kit.dialog({")
        .expect("share dialog is created");
    let share_request_pos = share_flow
        .find("RS.invoke('api_contact_card'")
        .expect("contact-card request is made");
    assert!(
        share_sheet_pos < share_request_pos,
        "share sheet must appear before contact-card generation begins"
    );
    assert!(contact_card_js.contains("function QrContactCard(text)"));
    // Contact cards stay pinned to v13-Q mask 0; test_qr_encoder.js proves byte identity.
    assert!(contact_card_js.contains("return QrEncode(text, { version: 13, ecc: 'Q', mask: 0 });"));
    assert!(contact_card_js.contains("var BYTE_COUNT_BITS = VERSION >= 10 ? 16 : 8;"));
    assert!(contact_card_js.contains("function drawVersionBits()"));
    assert!(contact_card_js.contains("0x1f25"));
    assert!(contact_card_js.contains("drawVersionBits();"));
    assert!(contact_card_js.contains("moduleFallsBehindLogo"));
    assert!(contact_card_js.contains("var logoSize = pixels * 0.155;"));
    assert!(contact_card_js.contains("var logoClearSize = logoSize * 1.18;"));
    assert!(
        contact_card_js
            .contains("drawRatspeakLogo(ctx, pixels / 2, pixels / 2, logoSize, qrSurface)")
    );
    assert!(contact_card_js.contains("var scanCanvas = document.createElement('canvas')"));
    assert!(contact_card_js.contains("scanCtx.drawImage(video"));
    assert!(contact_card_js.contains("detector.detect(scanCanvas)"));
    assert!(contact_card_js.contains("window.jsQR(image.data, width, height"));
    assert!(contact_card_js.contains("contact-scan-file-input"));
    assert!(contact_card_js.contains("'Use camera</button>'"));
    assert!(contact_card_js.contains("'Choose image</button>'"));
    assert!(!contact_card_js.contains("Take Photo"));
    assert!(!contact_card_js.contains("Choose Photo"));
    assert!(contact_card_js.contains("getQrScannerEnvironment"));
    assert!(contact_card_js.contains("env.prefer_live_scanner === false"));
    assert!(contact_card_js.contains("RATSPEAK_MARK_PATHS"));
    assert!(contact_card_js.contains("drawOfficialRatspeakMark"));
    assert!(contact_card_js.contains("new Path2D(RATSPEAK_MARK_PATHS[i])"));
    assert!(
        contact_card_js
            .contains("RS.kit.hash.copy(address, { form: 'full', noun: 'LXMF address' })")
    );
    assert!(!contact_card_js.contains("Share Card"));
    assert!(!contact_card_js.contains("contact-share-card"));
    assert!(!contact_card_js.contains("contact-scan-check"));
    assert!(!contact_card_js.contains("function showContactAddDial"));
    // The paper share popup keeps its centred sheet; the contact card and scanner are kit dialogs.
    assert!(views_css.contains(".contact-share-sheet"));
    assert!(contact_card_js.contains("className: 'qr-scan',"));
    assert!(contact_card_js.contains(
        "'<div class=\"ui-viewfinder qr-scan-camera\" role=\"img\" aria-label=\"Camera preview\">"
    ));
    assert!(views_css.contains(".contact-card-address"));
    assert!(views_css.contains("overflow-wrap: anywhere;"));
    assert!(responsive_css.contains(
        ".fab-dial-btn svg {\n        display: block;\n        width: 22px;\n        height: 22px;"
    ));
    assert!(responsive_css.contains(".view-fab.dial-open"));
    assert!(tauri_build.contains("build_dashboard_css();"));
    assert!(tauri_build.contains(r#""10-views.css""#));
    assert!(tauri_build.contains(r#""13-responsive.css""#));
    assert!(android_main.contains("WebViewCompat.getCurrentWebViewPackage(this)"));
    assert!(android_main.contains("gmsLabel.contains(\"microg\", ignoreCase = true)"));
    assert!(android_main.contains("fun getQrScannerEnvironment(): String"));
    assert!(android_main.contains("put(\"microg_detected\", microGDetected)"));
    assert!(android_main.contains("put(\"prefer_live_scanner\", preferLive)"));

    assert!(contact_card_rs.contains(r#"const CONTACT_CARD_PREFIX: &str = "RSCP2:""#));
    assert!(contact_card_rs.contains(r#"const CONTACT_CARD_V1_PREFIX: &str = "RSCP1:""#));
    assert!(
        contact_card_rs
            .contains("db::set_contact_kind(&p, &dest_for_db, &id_for_db, &kind, &caps);")
    );
    assert!(contact_card_rs.contains("Identity::from_public_key(&public_key)"));
    assert!(contact_card_rs.contains("Destination::hash_from_name_and_identity(LXMF_APP_NAME"));
    assert!(contact_card_rs.contains("mgr.update_remote_identity(&dest_hash, &card.public_key)"));
    assert!(contact_card_rs.contains("lxmf_persistence::persist_current_delta("));
    assert!(!contact_card_rs.contains("mgr.save_crypto_state()"));
    assert!(contact_card_rs.contains("save_contact_with_identity_pubkey"));
    assert!(db.contains("pub fn save_contact_with_identity_pubkey"));

    assert!(lib.contains("commands::contact_card::api_contact_card"));
    assert!(lib.contains("commands::contact_card::api_preview_contact_card"));
    assert!(lib.contains("commands::contact_card::import_contact_card"));
}

#[test]
fn mobile_contacts_tab_keeps_desktop_header_out_of_search_flow() {
    let root = repo_root();
    // One pane header on every platform: the title, the count, and Add; search below it.
    let index = read_source(root.join("dashboard/index.html")).expect("index html");
    let contacts_view = index
        .split(r#"<div class="view" id="view-contacts">"#)
        .nth(1)
        .and_then(|tail| tail.split(r#"<div class="view" id="view-network">"#).next())
        .expect("contacts view");
    let head = contacts_view.find("ui-pane-head").expect("pane header");
    let search = contacts_view.find("ui-pane-search").expect("search");
    assert!(head < search);
    assert!(contacts_view.contains(r#"id="contacts-search" placeholder="Search contacts""#));
    let nav = read_source(root.join("dashboard/static/js/nav.js")).expect("nav js");
    assert!(
        nav.contains("if (el.closest('.connections-header, .lxmf-sidebar, .ui-pane-search')) {")
    );
}

#[test]
fn mobile_tab_swipe_uses_bottom_bar_slots_without_view_slide_animation() {
    let nav = read_source(repo_root().join("dashboard/static/js/nav.js")).expect("nav js");
    assert!(nav.contains("var MOBILE_TAB_SLOTS = ['peers', 'message', 'channels', 'more'];"));
    assert!(nav.contains(
        "var MORE_VIEWS = ['contacts', 'identity', 'network', 'activity', 'games', 'settings'];"
    ));
    assert!(nav.contains("function _mobileTabSlot(viewId)"));
    assert!(nav.contains("function _viewForMobileTabSlot(slot)"));
    assert!(nav.contains("function blockMobileNavigation(ms)"));
    assert!(nav.contains("window.RS.blockMobileNavigation = blockMobileNavigation;"));
    assert!(
        nav.contains("if (_isMobileNavigationBlocked()) {\n                e.stopPropagation();")
    );
    assert!(nav.contains("localStorage.setItem('ratspeak_more_view', viewId)"));

    let start = nav.find("function initTabSwipe()").expect("initTabSwipe");
    let tail = &nav[start..];
    let end = tail
        .find("\n}\n\nvar FIRST_RUN_ANNOUNCE_HINT_KEY")
        .expect("initTabSwipe end");
    let init_tab_swipe = &tail[..end];
    assert!(init_tab_swipe.contains("MOBILE_TAB_SLOTS.indexOf(_mobileTabSlot(currentView))"));
    assert!(init_tab_swipe.contains("_viewForMobileTabSlot(MOBILE_TAB_SLOTS[nextIdx])"));
    assert!(init_tab_swipe.contains("if (_isMobileNavigationBlocked()) return true;"));
    assert!(init_tab_swipe.contains("switchView(targetView);"));
    assert!(
        !init_tab_swipe.contains("transition:"),
        "bottom-tab swipes should switch slots directly instead of overlapping full-screen slide animations"
    );
    assert!(
        !init_tab_swipe.contains("TAB_VIEWS[nextIdx]"),
        "More destinations must collapse to the More bottom-bar slot for swipe math"
    );
}

#[test]
fn mobile_haptics_use_tauri_plugin_commands_and_semantic_feedback() {
    let root = repo_root();
    let state_js = read_source(root.join("dashboard/static/js/state.js")).expect("state js");
    let nav = read_source(root.join("dashboard/static/js/nav.js")).expect("nav js");
    let settings_js =
        read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    let index_html = read_source(root.join("dashboard/index.html")).expect("dashboard html");
    let gestures = read_source(root.join("dashboard/static/js/gestures.js")).expect("gestures js");
    let constants =
        read_source(root.join("dashboard/static/js/constants.js")).expect("constants js");
    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    let games = read_source(root.join("dashboard/static/js/games_tab.js")).expect("games js");
    let mut js_files = Vec::new();
    collect_files(&root.join("dashboard/static/js"), &mut js_files);

    assert!(state_js.contains("impactFeedback: 'impact_feedback'"));
    assert!(state_js.contains("notificationFeedback: 'notification_feedback'"));
    assert!(state_js.contains("selectionFeedback: 'selection_feedback'"));
    assert!(state_js.contains("'plugin:haptics|'"));
    assert!(nav.contains("case 'success':"));
    assert!(nav.contains("case 'warning':"));
    assert!(nav.contains("case 'error':"));
    assert!(nav.contains("step.kind === 'impact'    ? 'impact_feedback'"));
    assert!(nav.contains("step.kind === 'notify'    ? 'notification_feedback'"));
    assert!(nav.contains("'selection_feedback'"));
    assert!(!nav.contains("{ payload: step.payload }"));
    assert!(nav.contains("var HAPTICS_STORAGE_KEY = 'rs-haptics-enabled';"));
    assert!(nav.contains("if (!getHapticsEnabled()) return;"));
    assert!(settings_js.contains("function initHapticsToggle()"));
    assert!(index_html.contains("data-settings-title=\"General\""));
    assert!(index_html.contains("id=\"haptics-enabled-toggle\""));
    assert!(
        !index_html.contains("id=\"haptics-enabled-toggle\" checked"),
        "haptics should default off"
    );
    assert!(gestures.contains("if (typeof haptic === 'function') haptic(name);"));
    assert!(gestures.contains("G.bindViewFabClick = function(target, handler, opts)"));
    assert!(gestures.contains("RIPPLE_HAPTIC_SELECTORS"));
    assert!(constants.contains("RIPPLE_HAPTIC_SELECTORS"));
    assert!(lxmf.contains("function _voiceHaptic(name)"));
    assert!(lxmf.contains("_voiceHaptic('success')"));
    assert!(lxmf.contains("_voiceHaptic('warning')"));
    assert!(lxmf.contains("RS.gestures.bindViewFabClick(fab, function(e) {"));
    assert!(
        !games.contains("games-fab-btn"),
        "Games starts a game from its header button, not a floating button"
    );

    for path in js_files
        .iter()
        .filter(|path| path.extension().is_some_and(|ext| ext == "js"))
    {
        let source = read_source(path).expect("js source");
        assert!(
            !source.contains("haptic(["),
            "{} should use semantic haptic names, not vibration arrays",
            path.display()
        );
        for digit in '0'..='9' {
            let needle = format!("haptic({digit}");
            assert!(
                !source.contains(&needle),
                "{} should use semantic haptic names, not raw durations",
                path.display()
            );
        }
    }
}

#[test]
fn message_actions_stage_touch_selection_and_preserve_accessible_actions() {
    let root = repo_root();
    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    let messaging_css =
        read_source(root.join("dashboard/static/css/09-messaging.css")).expect("messaging css");
    let nav = read_source(root.join("dashboard/static/js/nav.js")).expect("nav js");
    let gestures = read_source(root.join("dashboard/static/js/gestures.js")).expect("gestures js");
    let emoji_picker =
        read_source(root.join("dashboard/static/js/emoji_picker.js")).expect("emoji picker js");
    let runtime =
        read_source(root.join("crates/ratspeak-runtime/src/lxmf.rs")).expect("runtime lxmf");
    let inbound =
        read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime lib");
    let messaging = read_source(root.join("crates/ratspeak-tauri/src/commands/messaging.rs"))
        .expect("messaging command");

    assert!(lxmf.contains("RS.gestures.attachLongPress(bubble"));
    assert!(lxmf.contains("function _messageSelectionIntersectsBubble(bubble)"));
    assert!(lxmf.contains("function _messageActionOwnsText(bubble, target)"));
    assert!(lxmf.contains("function _messageElevatedTextStartsNativeSelection(touch, bubble)"));
    assert!(lxmf.contains("function _handleNativeMessageCopy()"));
    assert!(lxmf.contains("document.addEventListener('copy', _handleNativeMessageCopy, true);"));
    assert!(lxmf.contains("if (_activeContextMenu !== active) return;"));
    assert!(lxmf.contains("_clearNativeMessageSelection();"));
    assert!(lxmf.contains("function _messageTouchStartsDirectControl(touch, bubble)"));
    assert!(lxmf.contains("function _messageLinkUrlAt(target)"));
    assert!(lxmf.contains(
        "if (_messageLinkUrlAt(target) && document.documentElement.dataset.inputModality !== 'touch') return 'actions';"
    ));
    assert!(lxmf.contains("function _rememberMessagePointerContextSelection(event, bubble)"));
    assert!(lxmf.contains("function _consumeMessagePointerContextSelection(bubble)"));
    assert!(lxmf.contains(
        "function _messageContextMenuDisposition(target, bubble, now, selectionExistedBeforePointer)"
    ));
    assert!(lxmf.contains("excludeZone: function(touch)"));
    assert!(lxmf.contains("hapticStages: [{ at: 0.55, level: 'light' }]"));
    assert!(lxmf.contains("return _messageElevatedTextStartsNativeSelection(touch, bubble) ||"));
    assert!(lxmf.contains("_messageTouchStartsDirectControl(touch, bubble);"));
    assert!(!lxmf.contains("preventDefaultOnStart: function()"));
    let chat_scroll =
        read_source(root.join("dashboard/static/js/chat_scroll.js")).expect("chat scroll js");
    assert!(chat_scroll.contains("container.addEventListener('touchstart', function()"));
    assert!(chat_scroll.contains("state.settleToken++;"));
    assert!(chat_scroll.contains("state.programmaticScrollUntil = 0;"));
    assert!(chat_scroll.contains("}, { passive: true });"));
    assert!(lxmf.contains("}, { passive: true });"));
    assert!(lxmf.contains("if (e.defaultPrevented) return;"));
    assert!(lxmf.contains("(t.closest('.msg-bubble') && _shouldPreserveLxmfComposerKeyboard())"));
    assert!(lxmf.contains("function _bindMessageFocusPreservingActivation"));
    assert!(lxmf.contains("preserveComposerKeyboard"));
    assert!(lxmf.contains("var _pendingMessageHoldActivation = null;"));
    assert!(lxmf.contains("var _messageHoldActivationSequence = 0;"));
    assert!(lxmf.contains("function _armPendingMessageHoldActivation(bubble, msgId, touch)"));
    assert!(lxmf.contains("function _releasePendingMessageHoldActivation(bubble, now)"));
    assert!(lxmf.contains("function _consumePendingMessageHoldContext(target, bubble, now)"));
    assert!(lxmf.contains("function _consumePendingMessageHoldActivation(event, surface, now)"));
    assert!(lxmf.contains("pending.surface !== surface || bubble !== pending.bubble"));
    assert!(lxmf.contains("container.querySelectorAll('.msg-cancel').forEach(function(btn)"));
    assert!(lxmf.contains("_bindMessageFocusPreservingActivation(btn, function()"));
    assert!(lxmf.contains("_cancelLxmfSend(btn.getAttribute('data-msg-id'));"));
    assert!(lxmf.contains("title: 'Cancel sending?'"));
    assert!(lxmf.contains(
        "Cancelled local retries. A copy already handed to the network may still arrive."
    ));
    assert!(lxmf.contains(
        "No live send remained. The local message was cancelled, but a copy may still arrive."
    ));
    assert!(messaging.contains("\"stop_scope\": \"preparation\""));
    assert!(messaging.contains("\"active_and_retries\""));
    assert!(messaging.contains("\"local_record_only\""));
    assert!(messaging.contains("\"live_owner_stopped\": stopped.live_owner_stopped"));
    assert!(messaging.contains("\"row_marked_stopped\": stopped.row_marked_stopped"));
    assert!(messaging.contains("\"stopped_retrying\": stopped.live_owner_stopped"));
    assert!(messaging.contains("\"may_have_left_device\": true"));
    assert!(inbound.contains("lxmf_step_starts_delivery_timeout"));
    assert!(inbound.contains("manager.cancel_outbound_message(msg_id)"));
    assert!(inbound.contains("\"step\": \"timeout\""));
    assert!(lxmf.contains("_armPendingMessageHoldActivation(bubble, msgId, touch);"));
    assert!(lxmf.contains("_releasePendingMessageHoldActivation(this);"));
    // The click a successful hold synthesizes never activates image, link, file, or quote.
    for guard in [
        "if (!img || _consumePendingMessageHoldActivation(e, img)) return;",
        "if (_consumePendingMessageHoldActivation(e, this)) return;",
        "if (_consumePendingMessageHoldActivation(e, save)) return;",
        "if (_consumePendingMessageHoldActivation(e, quote)) return;",
    ] {
        assert!(lxmf.contains(guard), "{guard}");
    }
    assert!(lxmf.contains("function _restoreLxmfComposerKeyboard"));
    assert!(lxmf.contains("window.RS.closeMessageActionMenu"));
    assert!(lxmf.contains("{ label: 'Opportunistic', icon: 'opportunistic', hint: 'Single packets. Best for short text.'"));
    assert!(lxmf.contains("{ label: 'Direct', icon: 'direct', hint: 'Opens a link first. Best for long text and files.'"));
    assert!(!lxmf.contains("label: 'Direct', icon: ICON_ROUTE"));
    assert!(lxmf.contains("function _copyToClipboard(text)"));
    assert!(lxmf.contains("function _messageMediaContextAction(msgData)"));
    assert!(lxmf.contains("function _resolveMessageImageFile(msgData)"));
    assert!(lxmf.contains("function _resolveMessageAttachmentFile(att)"));
    assert!(lxmf.contains("var mediaAction = _messageMediaContextAction(msgData);"));
    assert!(!lxmf.contains("<span>Select Text</span>"));
    assert!(!lxmf.contains("data-message-action', 'select-text"));
    assert!(lxmf.contains("' msg-ctx-copy', 'copy-message', 'copy', 'Copy'"));
    assert!(lxmf.contains("isSelected ? 'Deselect' : 'Select'"));
    assert!(lxmf.contains("label: canCopyImage ? 'Copy image' : 'Save image'"));
    assert!(lxmf.contains("label: 'Save file'"));
    assert!(lxmf.contains("menu.setAttribute('role', 'dialog')"));
    assert!(lxmf.contains("menu.setAttribute('aria-modal', 'false')"));
    assert!(lxmf.contains("menu.setAttribute('aria-label', 'Message actions');"));
    assert!(!lxmf.contains("menu.setAttribute('role', 'menu')"));
    // No hover toolbar: right-click, a long press, or the context-menu key opens the menu.
    assert!(!lxmf.contains("msg-hover"));
    assert!(
        lxmf.contains("if (!(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) return;")
    );
    assert!(
        lxmf.contains(
            "if (selectionExistedBeforePointer === false) _clearNativeMessageSelection();"
        )
    );
    assert!(!lxmf.contains("function _enterMessageTextSelectionMode("));
    assert!(!lxmf.contains("function _exitMessageTextSelectionMode("));
    assert!(
        lxmf.contains("if (_messageActionOwnsText(_activeContextMenu.bubble, e.target)) return;")
    );
    assert!(!lxmf.contains("msg-text-selection-guide"));
    assert!(!lxmf.contains("Text selected. Adjust the selection or choose Done."));
    assert!(lxmf.contains("function _messageActivationExpectsFocus(event)"));
    assert!(lxmf.contains("var _deferredConversationRenderOwnerHash = null;"));
    assert!(lxmf.contains("var _deferredConversationRenderGeneration = 0;"));
    assert!(lxmf.contains("function _deferActiveMessageInteractionRender(options)"));
    assert!(lxmf.contains("function _pendingRenderReleaseOwnsCurrentConversation()"));
    assert!(lxmf.contains("function _scheduleDeferredConversationRenderAfterPointer()"));
    assert!(
        lxmf.contains("if (!_deferredConversationRenderOptions) _deferConversationRender({});")
    );
    assert!(lxmf.contains("function _flushDeferredConversationRender(expectedGeneration)"));
    assert!(lxmf.contains("if (_deferActiveMessageInteractionRender(options)) return;"));
    assert!(lxmf.contains("document.addEventListener('click', clickAfterRelease, true);"));
    assert!(lxmf.contains("record.fallbackTimer = setTimeout(runFlush, 450);"));
    assert!(lxmf.contains("document.addEventListener('touchcancel', cancelRelease, true);"));
    assert!(lxmf.contains("flushDeferredRender: false"));
    assert!(lxmf.contains("function _prepareMessageActionTarget(msgData, bubble, trigger, x, y)"));
    assert!(!lxmf.contains("function _captureMessageInteractionForRender()"));
    assert!(!lxmf.contains("function _restoreMessageInteractionAfterRender(state, container)"));
    assert!(
        lxmf.contains("function _restoreRenderedMessageActionFocus(msgId, emoji, focusExpected)")
    );
    assert!(lxmf.contains("function _optimisticApplyReaction"));
    assert!(lxmf.contains("showToast(ok ? 'Message copied'"));
    assert!(gestures.contains("var preventDefaultOnStart = opts.preventDefaultOnStart || null;"));
    assert!(gestures.contains(
        "var touchStartOpts = preventDefaultOnStart ? { passive: false } : { passive: true };"
    ));
    assert!(emoji_picker.contains("btn.addEventListener('touchstart', function(e) { e.preventDefault(); }, { passive: false });"));
    assert!(messaging_css.contains(".lxmf-messages.is-acting .msg-row:not(.is-pressed)"));
    assert!(messaging_css.contains(".msg-row:is(.is-selected, .is-pressed) .msg-bubble"));
    assert!(messaging_css.contains(".msg-text { display: flow-root;"));
    assert!(messaging_css.contains("-webkit-touch-callout: default;"));
    assert!(messaging_css.contains("html[data-input-modality=\"touch\"] .msg-text {"));
    assert!(messaging_css.contains(
        "html[data-input-modality=\"touch\"] .lxmf-messages.is-acting .msg-row.is-pressed .msg-text"
    ));
    assert!(messaging_css.contains("touch-action: auto;"));
    assert!(!messaging_css.contains(".msg-hover"));
    assert!(!messaging_css.contains(".msg-text-selection-guide"));
    assert!(messaging_css.contains(".msg-menu { min-width: 248px; }"));
    // A phone's hold opens the reactions above the message and the actions below it, never a sheet.
    assert!(messaging_css.contains(".msg-at { position: fixed;"));
    assert!(!messaging_css.contains(".msg-sheet"));
    assert!(!lxmf.contains("msg-sheet"));
    assert!(lxmf.contains("placement = RS.kit.placeAround({"));
    assert!(lxmf.contains("function _layoutMessageActionPanels(state, allowScroll)"));
    assert!(nav.contains("RS.closeMessageActionMenu()"));

    assert!(runtime.contains("RATSPEAK_CHAT_CUSTOM_TYPE"));
    assert!(runtime.contains("ratspeak.chat.v1"));
    assert!(runtime.contains("decode_ratspeak_chat_extension"));
    assert!(inbound.contains("apply_inbound_ratspeak_reaction"));
    assert!(inbound.contains("\"reply_to_id\": reply_to_id"));
    assert!(inbound.contains("\"reaction_update\""));
    assert!(messaging.contains("\"reaction_update\""));
}

#[test]
fn optimistic_lxmf_cancel_is_native_before_canonical_reconciliation() {
    let root = repo_root();
    let state = read_source(root.join("crates/ratspeak-runtime/src/state.rs")).expect("state rs");
    let messaging = read_source(root.join("crates/ratspeak-tauri/src/commands/messaging.rs"))
        .expect("messaging command");
    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");

    assert!(state.contains("pub fn begin_lxmf_client_send"));
    assert!(state.contains("pub fn cancel_lxmf_client_send"));
    assert!(state.contains("pub fn publish_canonical"));
    assert!(state.contains("self.clear_lxmf_client_sends();"));
    assert!(messaging.contains("finalize_lxmf_client_send"));
    assert!(messaging.contains("LxmfClientSendCancellation::Preparing"));
    assert!(messaging.contains("LxmfClientSendCancellation::Queued"));
    assert!(lxmf.contains("_pendingLxmfCancelByClientId[msgId] = true;"));
    assert!(lxmf.contains("return _invokeLxmfCancel(msgId).then(function(resp)"));
    assert!(lxmf.contains("title: 'Cancel sending?'"));
    assert!(lxmf.contains("var eventMsgId = data.msg_id || data.client_msg_id;"));
}

#[test]
fn first_run_announce_hint_waits_for_online_mobile_interface() {
    let root = repo_root();
    let nav = read_source(root.join("dashboard/static/js/nav.js")).expect("nav js");
    let events = read_source(root.join("dashboard/static/js/tauri_events.js")).expect("events js");
    let settings = read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    let system =
        read_source(root.join("crates/ratspeak-tauri/src/commands/system.rs")).expect("system rs");
    let runtime = read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime rs");
    let rns_config =
        read_source(root.join("crates/ratspeak-runtime/src/rns_config.rs")).expect("rns config");
    let animations =
        read_source(root.join("dashboard/static/css/12-animations.css")).expect("animations css");

    assert!(nav.contains("Tap and hold to announce"));
    assert!(nav.contains("first-run-hint-svg"));
    assert!(nav.contains("<rect x=\"4\" y=\"16\" width=\"16\" height=\"4.5\" rx=\"2.25\"/>"));
    assert!(!nav.contains("<path d=\"M2 12 7 2l5 10-5 10z\""));
    assert!(nav.contains("function _firstRunMobileEligible()"));
    assert!(nav.contains("if (window.__RATSPEAK_DESKTOP__) return false;"));
    assert!(nav.contains("window.__RATSPEAK_MOBILE__ === true"));
    assert!(nav.contains("function updateFirstRunInterfaceHintGate(data)"));
    assert!(nav.contains("_firstRunConfiguredInterfaceCount(data) > 0"));
    assert!(nav.contains("_firstRunHasConfiguredInterface !== true"));
    assert!(nav.contains("_anyInterfaceOnline !== true"));
    assert!(nav.contains("if (opts.persist) _setFirstRunHintDone();"));
    assert!(nav.contains("if (opts.auto) _firstRunHintAutoHiddenThisSession = true;"));
    assert!(nav.contains("scheduleFirstRunTooltip(2000);"));
    assert!(
        events
            .contains("if (_anyInterfaceOnline && typeof scheduleFirstRunTooltip === 'function')")
    );
    assert!(events.contains("updateFirstRunInterfaceHintGate(data)"));
    assert!(settings.contains("clearFirstRunAnnounceHintDone"));
    assert!(system.contains("app_private_rns_config_dir"));
    assert!(system.contains("remove app-private Reticulum config"));
    assert!(runtime.contains("strip_legacy_default_auto_interface(&source_content)"));
    assert!(rns_config.contains("pub fn strip_legacy_default_auto_interface"));
    assert!(animations.contains("bottom: calc(62px + var(--sab) + 20px);"));
    assert!(animations.contains("background: var(--surface-sheet);"));
    assert!(animations.contains(".first-run-hint-icon"));
    assert!(animations.contains("background: var(--accent-a12);"));
}

#[test]
fn identity_management_is_first_class_tab() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("index html");
    assert!(index.contains(r#"data-view="identity""#));
    assert!(index.contains(r#"id="view-identity""#));
    // One Add menu replaces the Import, Hardware, and Create toolbar buttons.
    assert!(index.contains(r#"id="identity-add-btn" aria-label="Add identity""#));
    assert!(!index.contains(r#"id="identity-import-btn""#));
    assert!(index.contains(r#"id="setup-import-identity-btn""#));
    assert!(index.contains("application/json,application/octet-stream,text/plain"));
    assert!(index.contains("M2.6 17.4A2 2 0 0 0 2 18.8V21"));
    let identity_nav_start = index
        .find(r#"<a class="ui-nav-item" data-view="identity""#)
        .expect("identity nav item");
    let identity_nav_rest = &index[identity_nav_start + 1..];
    let identity_nav_end = identity_nav_rest
        .find(r#"<a class="ui-nav-item""#)
        .map(|offset| identity_nav_start + 1 + offset)
        .unwrap_or(index.len());
    let identity_nav = &index[identity_nav_start..identity_nav_end];
    assert!(identity_nav.contains("M2.6 17.4A2 2 0 0 0 2 18.8V21"));
    assert!(!identity_nav.contains(r#"<circle cx="7.5" cy="15.5" r="5.5""#));
    assert!(!index.contains(r#"<circle cx="7.5" cy="15.5" r="5.5""#));
    assert!(!index.contains("Import identity backup"));
    assert!(!index.contains(r#"<path d="M7 8l5-5 5 5"/>"#));

    let nav = read_source(root.join("dashboard/static/js/nav.js")).expect("nav js");
    assert!(nav.contains("'identity'"));
    assert!(nav.contains("var DEFAULT_MORE_VIEW = 'identity';"));
    assert!(!nav.contains("'identity': 'settings'"));

    let identity_js =
        read_source(root.join("dashboard/static/js/identity.js")).expect("identity js");
    assert!(identity_js.contains("api_preview_identity_import_base64"));
    assert!(identity_js.contains("api_export_identity_backup_base64"));
    assert!(identity_js.contains("api_export_identity_reticulum_base64"));
    assert!(identity_js.contains("api_export_identity_reticulum_base32"));
    assert!(identity_js.contains("Export the private key?"));
    assert!(identity_js.contains("function exportIdentityBackup(hash)"));
    assert!(identity_js.contains("A .rsi file locked with a backup PIN. Restores your name too."));
    assert!(identity_js.contains("function openIdentityAddMenu(trigger)"));
    assert!(identity_js.contains("supportsHardwareIdentities()"));
    assert!(identity_js.contains("function openRatspeakBackupImportPinModal"));
    assert!(identity_js.contains("function openEncryptedIdentityExportModal"));
    assert!(identity_js.contains("passcode: importPasscode"));
    // The backup PIN goes as the backup's `passcode`, beside the identity's own.
    assert!(identity_js.contains("auth.passcode = pin;"));
    assert!(identity_js.contains("protectIdentityWithPasscode(data.hash, importPasscode)"));
    assert!(!identity_js.contains(r#"<path d="M7 16l5 5 5-5"/>"#));
    assert!(identity_js.contains("function identityImportFormatChoices()"));
    assert!(identity_js.contains("function identityExportFormatChoices()"));
    assert!(identity_js.contains("Reticulum identity key"));
    assert!(identity_js.contains("Reticulum key as text"));
    assert!(identity_js.contains("reticulum-base32"));
    assert!(!identity_js.contains("NomadNet"));
    assert!(!identity_js.contains("Sideband"));
    assert!(identity_js.contains("function resetPendingIdentityImport()"));
    assert!(identity_js.contains("fileInput.addEventListener('cancel'"));
    assert!(identity_js.contains("function openIdentityBackupWithAndroid()"));
    assert!(identity_js.contains("window.RatspeakAndroid.importIdentityBackup();"));
    assert!(
        identity_js.contains(
            "function handleImportBackupPayload(fileName, fileSize, b64, expectedFormat)"
        )
    );
    assert!(identity_js.contains("var fromSetup = !!window._identityImportFromSetup;"));
    assert!(identity_js.contains("var activateHtml = fromSetup ? ''"));
    assert!(identity_js.contains("completeSetupAfterIdentityImport(data);"));
    assert!(identity_js.contains("Choose Reticulum Identity Key to import this file."));
    assert!(identity_js.contains("Choose Ratspeak Identity Backup to import this file."));
    assert!(identity_js.contains("mimeType: 'application/octet-stream'"));
    assert!(identity_js.contains("function saveIdentityBackupWithAndroid(fileName, backupBase64)"));
    assert!(
        identity_js
            .contains("function saveIdentityDocumentWithAndroid(fileName, dataBase64, mimeType)")
    );
    assert!(
        identity_js
            .contains("window.RatspeakAndroid.exportIdentityBackup(fileName, backupBase64);")
    );
    assert!(
        identity_js.contains("window.RatspeakAndroid.saveIdentityDocument(fileName, dataBase64")
    );
    assert!(!identity_js.contains("navigator.share({ files"));
    assert!(!identity_js.contains("Identity backup ready"));
    assert!(!identity_js.contains("Export Backup"));
    assert!(identity_js.contains("function deleteIdentityByHash(hash)"));
    assert!(identity_js.contains("_identitySmallBtn('Change PIN', 'pin-change')"));
    assert!(identity_js.contains("_identitySmallBtn('Change PIN', 'hardware-pin')"));
    assert!(identity_js.contains("function viewActiveRecoveryPhrase()"));
    assert!(identity_js.contains("var active = activeIdentity();"));
    assert!(identity_js.contains("viewRecoveryPhrase(active);"));
    assert!(identity_js.contains("function exportActiveIdentity()"));
    assert!(
        identity_js
            .contains("exportIdentityBackup((active && active.hash) || activeIdentityHash);")
    );
    assert!(identity_js.contains("function openHardwareChangePinModal"));
    assert!(identity_js.contains("RS.invoke('hw_change_pin', { hash: target.hash"));
    assert!(identity_js.contains("M2.6 17.4A2 2 0 0 0 2 18.8V21"));

    // Status, PIN, recovery phrase, and export live on the identity's page.
    let detail_start = identity_js
        .find("function identityDetailHtml(ident)")
        .expect("identity detail renderer");
    let detail_tail = &identity_js[detail_start..];
    let detail_end = detail_tail
        .find("\nfunction renderIdentityPage()")
        .expect("identity detail renderer end");
    let detail_source = &detail_tail[..detail_end];
    for action in [
        "status",
        "pin-set",
        "pin-change",
        "phrase",
        "export",
        "autolock",
        "delete",
        "share",
        "switch",
        "rename",
    ] {
        assert!(
            detail_source.contains(&format!("'{action}'"))
                || detail_source.contains(&format!("\"{action}\"")),
            "identity detail offers {action}"
        );
    }
    assert!(detail_source.contains("Your first identity can\u{2019}t be deleted."));
    assert!(detail_source.contains(
        "You can\u{2019}t delete your only identity, instead, do a factory reset in Settings \u{203a} Storage."
    ));

    let dialogs_js = read_source(root.join("dashboard/static/js/dialogs.js")).expect("dialogs js");
    assert!(dialogs_js.contains("built.sheet.addEventListener('keydown'"));
    assert!(!dialogs_js.contains("built.overlay.addEventListener('keydown'"));
    assert!(dialogs_js.contains("glyph.classList.add('ui-ico');"));
    assert!(dialogs_js.contains("text.appendChild(_rsText('small', '', choice.hint));"));

    let index = read_source(root.join("dashboard/index.html")).expect("index html");
    assert!(index.contains(r#"<h2 class="ui-pane-title" id="identity-title">Identities</h2>"#));
    assert!(!index.contains("Identity Management"));
    assert!(!index.contains("id=\"identity-export-btn\""));
    assert!(!index.contains("identity-panel-actions"));
    // Identity's rows live on the Identity page; Settings keeps one row that opens it.
    assert!(!index.contains(r#"data-settings-panel="panel-settings-identity""#));
    assert!(!index.contains(r#"id="panel-settings-identity""#));
    assert!(!index.contains(r#"id="settings-backup-identity-btn""#));
    assert!(!index.contains(r#"id="settings-view-recovery-phrase-btn""#));
    let general_panel = index
        .split(r#"id="panel-settings-general""#)
        .nth(1)
        .and_then(|tail| tail.split(r#"id="panel-settings-appearance""#).next())
        .expect("General settings panel");
    assert!(general_panel.contains(r#"id="settings-open-identity""#));

    let settings_js =
        read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    assert!(settings_js.contains("function settingsCurrentActiveIdentity()"));
    assert!(settings_js.contains("function syncSettingsIdentityActions()"));
    assert!(settings_js.contains("openIdentityPage()"));
    assert!(settings_js.contains("rs-dialog-clear-status"));
    assert!(settings_js.contains("submitStatus('')"));
    assert!(
        settings_js.contains("window.syncSettingsIdentityActions = syncSettingsIdentityActions;")
    );

    let views_css = read_source(root.join("dashboard/static/css/10-views.css")).expect("views css");
    assert!(views_css.contains(".person-head > .person-wrap"));
    assert!(!views_css.contains(".identity-management-grid"));
    assert!(views_css.contains(".selector-badge:disabled"));

    let modals_css =
        read_source(root.join("dashboard/static/css/08-modals.css")).expect("modals css");
    assert!(!modals_css.contains(".bottom-sheet-title-with-icon"));
    assert!(modals_css.contains("flex-direction: column;"));

    let android_activity = read_source(
        root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt"),
    )
    .expect("android main activity");
    assert!(
        android_activity
            .contains("fun exportIdentityBackup(fileName: String, backupBase64: String)")
    );
    assert!(android_activity.contains(
        "fun saveIdentityDocument(fileName: String, dataBase64: String, mimeType: String)"
    ));
    assert!(android_activity.contains("fun importIdentityBackup()"));
    assert!(android_activity.contains("Intent.ACTION_CREATE_DOCUMENT"));
    assert!(android_activity.contains("?: \"application/octet-stream\""));
    assert!(android_activity.contains("launchIdentityDocumentSave(safeName, bytes, mimeType)"));
    assert!(android_activity.contains("Intent.ACTION_OPEN_DOCUMENT"));
    assert!(android_activity.contains("contentResolver.openOutputStream(uri)"));
    assert!(android_activity.contains("contentResolver.openInputStream(uri)"));
    assert!(android_activity.contains("MAX_IDENTITY_IMPORT_BYTES"));
    assert!(android_activity.contains("_onAndroidIdentityExportResult"));
    assert!(android_activity.contains("_onAndroidIdentityImportResult"));

    let setup_js = read_source(root.join("dashboard/static/js/setup.js")).expect("setup js");
    assert!(setup_js.contains("function completeSetupAfterIdentityImport()"));
    assert!(setup_js.contains("function restartSetupCore()"));
    assert!(setup_js.contains("}).then(runConnectingProgress);"));
    assert!(setup_js.contains("function setupCompletionView()"));
    assert!(setup_js.contains("window.location.href = '/#' + setupCompletionView()"));
    assert!(!setup_js.contains("window.location.href = '/#dashboard'"));
    let nav_js = read_source(root.join("dashboard/static/js/nav.js")).expect("nav js");
    assert!(nav_js.contains("function _viewForNavigationSurface(viewId)"));
    assert!(nav_js.contains("appUsesMobileNavigation()"));
    let state_js = read_source(root.join("dashboard/static/js/state.js")).expect("state js");
    assert!(state_js.contains("function appUsesMobileNavigation()"));
    assert!(state_js.contains("function appLandingView()"));
    let identity_js =
        read_source(root.join("dashboard/static/js/identity.js")).expect("identity js");
    assert!(!identity_js.contains("window.location.href = '/#dashboard'"));

    let tauri_lib = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri lib");
    assert!(tauri_lib.contains("api_export_identity_reticulum_base64"));
    assert!(tauri_lib.contains("api_export_identity_reticulum_base32"));
    assert!(tauri_lib.contains("hw_change_pin"));
    assert!(tauri_lib.contains("unlock_identity"));

    let identity_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/identity.rs"))
        .expect("identity command source");
    assert!(identity_rs.contains("identity duplicate check db task panicked"));
    assert!(identity_rs.contains("Identity already exists"));
    assert!(identity_rs.contains("base32-private-key"));
    assert!(identity_rs.contains("api_export_identity_reticulum_base64"));
    assert!(identity_rs.contains("api_export_identity_reticulum_base32"));
    assert!(identity_rs.contains("pub async fn unlock_identity"));
    assert!(identity_rs.contains("pub(crate) async fn unlock_protected_identity"));
}

#[test]
fn hardware_new_identity_reset_flow_handles_initialized_keys() {
    let root = repo_root();
    let identity_js =
        read_source(root.join("dashboard/static/js/identity.js")).expect("identity js");
    let setup_js = read_source(root.join("dashboard/static/js/setup.js")).expect("setup js");
    let state_js = read_source(root.join("dashboard/static/js/state.js")).expect("state js");
    let hardware_rs =
        read_source(root.join("crates/ratspeak-runtime/src/hardware.rs")).expect("hardware rs");

    assert!(state_js.contains("function supportsHardwareIdentities()"));
    assert!(state_js.contains("if (isTauriMobile()) return false;"));
    assert!(setup_js.contains("!supportsHardwareIdentities()"));
    assert!(identity_js.contains("!supportsHardwareIdentities()"));
    assert!(!setup_js.contains("typeof isMobile === 'function') && isMobile()"));

    assert!(identity_js.contains("function _hwConfirmOverwriteIfNeeded"));
    assert!(identity_js.contains("title: 'Reset this security key?'"));
    assert!(identity_js.contains("RS.invoke('hw_reset_piv')"));
    assert!(identity_js.contains("function _hwIsFactoryDefaultPinError"));
    assert!(identity_js.contains("function _hwRecoverNonFactoryPinForProvision"));
    assert!(identity_js.contains("_hwRecoverNonFactoryPinForProvision(msg);"));
    assert!(identity_js.contains("? 'Enter your PIN to continue.'"));
    assert!(identity_js.contains(r#"placeholder="PIN""#));
    assert!(!identity_js.contains(r#"placeholder="Passcode""#));
    assert!(identity_js.contains("msg = 'Incorrect PIN.';"));
    assert!(!identity_js.contains("title: 'Overwrite this key?'"));
    assert!(!identity_js.contains("confirmText: 'Overwrite'"));
    assert!(identity_js.contains("RS.invoke('hw_change_pin', { hash: target.hash"));

    let views_css = read_source(root.join("dashboard/static/css/10-views.css")).expect("views css");
    assert!(views_css.contains(".hw-unlock-input:focus::placeholder { color: transparent; }"));
    assert!(views_css.contains("stroke-linecap: round;"));

    assert!(hardware_rs.contains("not at the factory default"));
    assert!(hardware_rs.contains("Reset the security key to set up a new Ratspeak identity"));
    assert!(hardware_rs.contains("pub fn change_pin("));
    assert!(hardware_rs.contains("Inserted YubiKey does not match this identity"));
}

#[test]
fn software_identity_creation_uses_passcode_and_backup_acknowledgement_flow() {
    let root = repo_root();
    let identity_js =
        read_source(root.join("dashboard/static/js/identity.js")).expect("identity js");
    let setup_js = read_source(root.join("dashboard/static/js/setup.js")).expect("setup js");
    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    let modals_css =
        read_source(root.join("dashboard/static/css/08-modals.css")).expect("modals css");
    let views_css = read_source(root.join("dashboard/static/css/10-views.css")).expect("views css");

    assert!(identity_js.contains("function identityPasscodeOptionHtml"));
    assert!(identity_js.contains("identityPasscodeOptionHtml('identity-create')"));
    assert!(identity_js.contains("bindIdentityPasscodeOption('identity-create')"));
    assert!(identity_js.contains("readIdentityPasscodeOption('identity-create')"));
    assert!(identity_js.contains("function protectIdentityWithPasscode"));
    assert!(identity_js.contains("RS.invoke('set_identity_passcode'"));
    assert!(identity_js.contains("RS.invoke('unlock_identity', { secret: secret })"));
    assert!(!identity_js.contains("RS.invoke('hw_unlock'"));
    assert!(identity_js.contains("identityPasscodeOptionHtml('restore-phrase')"));
    assert!(identity_js.contains("} else {\n            restore();\n        }"));

    assert!(identity_js.contains("'Show the ' + RECOVERY_PHRASE_WORDS + ' words</button>'"));
    assert!(identity_js.contains(
        "I\u{2019}ve written down the ' + RECOVERY_PHRASE_WORDS + ' words and stored them safely."
    ));
    assert!(identity_js.contains("id=\"recovery-backup-copy\""));
    assert!(identity_js.contains("locked: requireConfirm,"));
    assert!(identity_js.contains("opts.requireConfirm !== false"));
    assert!(!identity_js.contains("function pickRecoveryVerifyPositions"));
    assert!(!identity_js.contains("function renderRecoveryVerifyFields"));
    assert!(!identity_js.contains("function validateRecoveryVerifyInputs"));
    assert!(!identity_js.contains("requireVerify"));
    assert!(!identity_js.contains("showVerifyStep"));
    assert!(!identity_js.contains("recovery-verify-fields"));
    assert!(identity_js.contains("passcodeProtected: !!passcode"));
    assert!(setup_js.contains("function showSetupRecoveryStep"));
    assert!(!setup_js.contains("function showSetupRecoveryVerifyStep"));
    assert!(!setup_js.contains("window.renderRecoveryVerifyFields"));
    assert!(!setup_js.contains("window.validateRecoveryVerifyInputs"));
    assert!(
        setup_js.contains("showSetupIdentityStep(document.getElementById('setup-step-backup'))")
    );
    assert!(setup_js.contains("showSetupRecoveryStep(data.mnemonic || '', genStep)"));
    assert!(index.contains(r#"id="setup-step-backup""#));
    assert!(!index.contains(r#"id="setup-step-backup-verify""#));
    assert!(!index.contains(r#"id="setup-verify-fields""#));
    assert!(!index.contains(r#"id="hw-step-verify""#));
    assert!(!index.contains(r#"id="hw-verify-fields""#));
    // First run is one card per step, without onboarding dots.
    assert!(!index.contains("setup-dot"));

    let _ = (modals_css, views_css);
    let ui_css =
        read_source(root.join("dashboard/static/css/07-ui-components.css")).expect("ui css");
    assert!(ui_css.contains(".ui-phrase.is-covered ol { filter: blur(6px);"));
    assert!(
        identity_js.contains("<span class=\"ui-switch\"><input type=\"checkbox\" role=\"switch\"")
    );
}

#[test]
fn identity_switch_refreshes_interface_state_without_stale_public_servers() {
    let root = repo_root();
    let health = read_source(root.join("dashboard/static/js/health.js")).expect("health js");
    let identity = read_source(root.join("dashboard/static/js/identity.js")).expect("identity js");
    let modals = read_source(root.join("dashboard/static/js/modals.js")).expect("modals js");
    let events =
        read_source(root.join("dashboard/static/js/tauri_events.js")).expect("tauri events js");
    let runtime_lib =
        read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime lib");
    let identity_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/identity.rs"))
        .expect("identity command");

    assert!(health.contains("function clearNetworkInterfaceCaches"));
    assert!(health.contains("function applyNetworkInterfacePayload"));
    assert!(health.contains("window._hubInterfacesData = empty;"));
    assert!(identity.contains("RS.listen('identity_switching'"));
    assert!(identity.contains("clearNetworkInterfaceCaches({ render: true });"));
    assert!(identity.contains("clearConnectPublicPending();"));
    assert!(identity.contains("refreshConnectPublicServers(null, { force: true });"));
    assert!(modals.contains("function refreshConnectPublicServers(ifaces, opts)"));
    assert!(modals.contains("function resumePublicServerInterface(server, match)"));
    assert!(modals.contains("RS.invoke('resume_interface'"));
    assert!(
        modals.contains("!opts.force && (window._hubInterfacesData || window._cachedConfigIfaces)")
    );
    assert!(events.contains("'resume_interface': 'Resuming'"));
    assert!(
        events.contains("applyNetworkInterfacePayload(data, { render: isViewActive('network') });")
    );
    assert!(runtime_lib.contains("teardown_rns_runtime_interfaces(&mgr.handle).await;"));
    assert!(runtime_lib.contains("TransportQuery::GetInterfaceStats"));
    assert!(
        runtime_lib.contains("rns_runtime::reticulum::teardown_interface(handle, iface.id).await;")
    );
    assert!(identity_rs.contains(
        "let ifaces = crate::rns_config::get_all_interfaces(&active_rns_config_dir(&state));"
    ));
    assert!(identity_rs.contains("emit_hub_interfaces(&state, ifaces);"));
}

#[test]
fn activity_producers_are_sealed_and_legacy_rows_have_one_masked_source() {
    let root = repo_root();
    let activity_mod = read_source(root.join("crates/ratspeak-runtime/src/activity/mod.rs"))
        .expect("activity mod");
    let producer = read_source(root.join("crates/ratspeak-runtime/src/activity/producer.rs"))
        .expect("activity producer facade");
    let emitter = read_source(root.join("crates/ratspeak-runtime/src/activity/emitter.rs"))
        .expect("activity emitter");

    assert!(activity_mod.contains("mod catalog;"));
    assert!(!activity_mod.contains("pub mod catalog;"));
    assert!(activity_mod.contains("pub mod producer;"));
    assert!(!activity_mod.contains("pub use classified::{ActivityDraft"));
    assert!(producer.contains("pub struct ProducerEvent(Payload);"));
    assert!(!producer.contains("pub struct ActivityDraft"));
    assert!(!producer.contains("pub time:"));
    assert!(!producer.contains("pub kind:"));
    assert!(!producer.contains("pub summary:"));
    assert!(!producer.contains("pub classification:"));
    assert!(emitter.contains("fn from_masked(event: &ActivityEventV1)"));
    assert!(!emitter.contains("fn from_masked(event: &ActivityDraft)"));

    let lifecycle = read_source(root.join("crates/ratspeak-runtime/src/activity/lifecycle.rs"))
        .expect("activity lifecycle");
    let admission = lifecycle
        .find("let Some(lease) = self.inner.shared.gate.try_admit()")
        .expect("recorder admission gate");
    let origin_validation = lifecycle
        .find("if !validate_origin()")
        .expect("origin validation under admission");
    let producer_build = lifecycle
        .find("let mut draft = match make()")
        .expect("lazy producer construction");
    assert!(admission < origin_validation);
    assert!(origin_validation < producer_build);

    for relative in [
        "crates/ratspeak-runtime/src/lib.rs",
        "crates/ratspeak-runtime/src/voice.rs",
        "crates/ratspeak-tauri/src/commands/interface_activity.rs",
        "crates/ratspeak-tauri/src/commands/messaging.rs",
        "crates/ratspeak-tauri/src/commands/network.rs",
    ] {
        let source = read_source(root.join(relative)).expect(relative);
        assert!(
            !source.contains(".record_event("),
            "async-capable migrated adapter bypasses its origin fence in {relative}"
        );
        assert!(
            source.contains("record_event_fenced("),
            "migrated adapter has no fenced Activity producer in {relative}"
        );
    }

    let runtime =
        read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime lib");
    assert!(runtime.contains("pub async fn send_announce_from_origin("));
    assert!(runtime.contains("pub async fn send_typed_announce_from_origin("));
    assert!(runtime.contains("submit_announce_intent("));
    assert!(runtime.contains("biased;\n                        _ = tick_shutdown.wait()"));
    assert!(runtime.contains("biased;\n            _ = shutdown.wait() => break"));
    assert!(runtime.contains("let poll_activity_origin = state.activity_request_fence();"));
    assert!(
        runtime.contains("poll_stats_loop(poll_state, poll_shutdown, poll_activity_origin).await")
    );
    let poll_loop = runtime
        .split("async fn poll_stats_loop(")
        .nth(1)
        .and_then(|tail| tail.split("async fn ").next())
        .expect("poll stats loop body");
    assert!(poll_loop.contains("if shutdown.is_triggered()"));
    let poll_startup = poll_loop
        .split("let mut prev_online")
        .next()
        .expect("poll startup marker segment");
    assert!(!poll_startup.contains("activity_request_fence()"));
    assert!(poll_startup.contains("runtime_activity_origin"));
    let poll_unit = poll_loop.split("loop {").nth(1).expect("poll receive unit");
    let poll_select = poll_unit.find("tokio::select!").unwrap();
    let poll_origin = poll_unit
        .find("let poll_activity_origin = state.activity_request_fence();")
        .unwrap();
    let poll_shutdown = poll_unit.find("if shutdown.is_triggered()").unwrap();
    assert!(poll_select < poll_origin && poll_origin < poll_shutdown);

    let direct_inbound = runtime
        .split("async fn handle_inbound_lxmf(")
        .nth(1)
        .and_then(|tail| tail.split("enum InboundLxmfSource").next())
        .expect("direct inbound loop");
    let direct_select = direct_inbound.find("let event = tokio::select!").unwrap();
    let direct_origin = direct_inbound
        .find("let activity_origin = state.activity_request_fence();")
        .unwrap();
    let direct_shutdown = direct_inbound.find("if shutdown.is_triggered()").unwrap();
    assert!(direct_select < direct_origin && direct_origin < direct_shutdown);

    let link_inbound = runtime
        .split("let link_inbound_state = state.clone();")
        .nth(1)
        .and_then(|tail| tail.split("tracing::info!(").next())
        .expect("link inbound loop");
    let link_select = link_inbound
        .find("let (data, link_id, resource_lease) = tokio::select!")
        .expect("fair packet/Resource receive with an owned attachment lease");
    let link_origin = link_inbound
        .find("link_inbound_state.activity_request_fence()")
        .unwrap();
    let link_shutdown = link_inbound
        .find("if link_inbound_shutdown.is_triggered()")
        .unwrap();
    assert!(link_select < link_origin && link_origin < link_shutdown);
    assert!(link_inbound.contains("Some(delivery.lease)"));
    let link_handler = link_inbound
        .find("handle_decrypted_lxmf_from_origin(")
        .expect("origin-bound Link payload handler");
    let link_handler_wait = link_inbound[link_handler..]
        .find(".await;")
        .map(|offset| link_handler + offset)
        .expect("awaited Link payload handling");
    let lease_release = link_inbound
        .find("drop(resource_lease);")
        .expect("attachment memory retained through payload processing");
    assert!(link_shutdown < link_handler && link_handler_wait < lease_release);

    let decrypt_from_origin = runtime
        .split("async fn handle_decrypted_lxmf_from_origin(")
        .nth(1)
        .and_then(|tail| tail.split("#[cfg(test)]").next())
        .expect("origin-bound decrypted inbound handler");
    assert!(!decrypt_from_origin.contains("activity_request_fence()"));
    assert!(decrypt_from_origin.contains("activity_origin: ActivityRequestFence"));

    let startup_announce = runtime
        .split("fn schedule_startup_auto_announce(")
        .nth(1)
        .and_then(|tail| tail.split("async fn submit_announce_intent(").next())
        .expect("startup auto-announce task");
    let startup_wait = startup_announce
        .find("_ = tokio::time::sleep(Duration::from_secs(2))")
        .unwrap();
    let startup_origin = startup_announce
        .find("let activity_origin = state.activity_request_fence();")
        .unwrap();
    let startup_shutdown = startup_announce.find("if shutdown.is_triggered()").unwrap();
    let startup_send = startup_announce
        .find("send_typed_announce_from_origin(")
        .unwrap();
    let startup_admitted = startup_announce
        .find("if !matches!(report.disposition, AnnounceSendDisposition::Failed)")
        .unwrap();
    assert!(
        startup_wait < startup_origin
            && startup_origin < startup_shutdown
            && startup_shutdown < startup_send
            && startup_send < startup_admitted
    );
    assert!(!startup_announce.contains("record_activity_if_current"));
    let lifecycle = rust_function_block(&runtime, "run_announce_lifecycle");
    assert!(lifecycle.contains("record_presence_lifecycle_activity("));

    let periodic_announce = runtime
        .split("// Auto-announce loop; any announce restarts the wait, as Sideband does.")
        .nth(1)
        .and_then(|tail| tail.split("let poll_state = state.clone();").next())
        .expect("periodic auto-announce loop");
    let periodic_wait = periodic_announce.find("tokio::time::sleep(wait)").unwrap();
    let periodic_origin = periodic_announce
        .find("periodic_state.activity_request_fence()")
        .unwrap();
    let periodic_shutdown = periodic_announce
        .find("if periodic_shutdown.is_triggered()")
        .unwrap();
    let periodic_send = periodic_announce
        .find("send_typed_announce_from_origin(")
        .unwrap();
    assert!(
        periodic_wait < periodic_origin
            && periodic_origin < periodic_shutdown
            && periodic_shutdown < periodic_send
    );

    for relative in [
        "crates/ratspeak-tauri/src/commands/games.rs",
        "crates/ratspeak-tauri/src/commands/identity.rs",
        "crates/ratspeak-tauri/src/commands/network.rs",
    ] {
        let source = read_source(root.join(relative)).expect(relative);
        assert!(source.contains("activity_request_fence()"));
        assert!(
            source.contains("_from_origin(") || source.contains("send_announce_from_origin("),
            "delayed announce path recaptures its Activity origin in {relative}"
        );
    }

    let mut production_sources = Vec::new();
    collect_files(
        &root.join("crates/ratspeak-runtime/src"),
        &mut production_sources,
    );
    collect_files(
        &root.join("crates/ratspeak-tauri/src"),
        &mut production_sources,
    );
    for path in production_sources
        .into_iter()
        .filter(|path| path.extension().and_then(|ext| ext.to_str()) == Some("rs"))
    {
        let source = read_source(&path).expect("production Rust source");
        assert!(
            !source.contains("emit_network_event("),
            "legacy producer call remains in {}",
            path.display()
        );
        assert!(
            !source.contains(".add_event("),
            "generic legacy event producer remains in {}",
            path.display()
        );
        let compact = source
            .chars()
            .filter(|character| !character.is_whitespace())
            .collect::<String>();
        for forbidden in [
            "emit_to_all(\"event\",",
            "emit_to_all(\"event_log\",",
            ".emit(\"event\",",
            ".emit(\"event_log\",",
            ".try_emit(\"event\",",
            ".try_emit(\"event_log\",",
        ] {
            assert!(
                !compact.contains(forbidden),
                "generic legacy event bus producer {forbidden} remains in {}",
                path.display()
            );
        }
    }

    let runtime_state =
        read_source(root.join("crates/ratspeak-runtime/src/state.rs")).expect("runtime state");
    assert!(!runtime_state.contains("pub fn add_event("));
    assert!(!runtime_state.contains("legacy_activity_capture_enabled"));
    let mut dashboard_sources = Vec::new();
    collect_files(&root.join("dashboard/static/js"), &mut dashboard_sources);
    for path in dashboard_sources
        .into_iter()
        .filter(|path| path.extension().and_then(|ext| ext.to_str()) == Some("js"))
    {
        let source = read_source(&path).expect("dashboard JavaScript");
        let compact = source
            .chars()
            .filter(|character| !character.is_whitespace())
            .collect::<String>();
        for forbidden in [
            "RS.listen('event',",
            "RS.listen('event_log',",
            "RS.listen(\"event\",",
            "RS.listen(\"event_log\",",
        ] {
            assert!(
                !compact.contains(forbidden),
                "generic legacy listener {forbidden} remains in {}",
                path.display()
            );
        }
    }
    let activity_frontend =
        read_source(root.join("dashboard/static/js/activity.js")).expect("activity frontend");
    assert!(!activity_frontend.contains("RS.listen('network_event',"));
    assert!(!activity_frontend.contains("RS.listen('network_log_level_changed',"));
    assert!(!activity_frontend.contains("typeof events !== 'undefined'"));
    let publish_start = emitter
        .find("fn try_publish(&self")
        .expect("typed Activity publisher");
    let publish_end = emitter[publish_start..]
        .find("fn try_publish_status")
        .map(|offset| publish_start + offset)
        .expect("typed status publisher");
    assert!(!emitter[publish_start..publish_end].contains("network_event"));
    let runtime_compact = runtime
        .chars()
        .filter(|character| !character.is_whitespace())
        .collect::<String>();
    for product_stream in ["stats_update", "system_status", "announce_received"] {
        assert!(
            runtime_compact.contains(&format!("emit_to_all(\"{product_stream}\",")),
            "product stream {product_stream} must remain independent of Activity"
        );
    }
    let health = read_source(root.join("dashboard/static/js/health.js")).expect("health js");
    assert!(health.contains("RS.listen('alert'"));
    assert!(health.contains("renderAlert(data)"));
}

#[test]
fn activity_bootstrap_is_listener_first_and_session_local() {
    let root = repo_root();
    let activity = read_source(root.join("dashboard/static/js/activity.js")).expect("activity js");
    let state = read_source(root.join("dashboard/static/js/state.js")).expect("state js");
    let identity = read_source(root.join("crates/ratspeak-tauri/src/commands/identity.rs"))
        .expect("identity commands");

    assert!(!activity.contains("localStorage"));
    assert!(!activity.contains("sessionStorage"));
    assert!(!activity.contains("enabled: false, level: activityLevel"));
    assert!(activity.contains("{ required: true }"));
    assert!(activity.contains("invoke('activity_status')"));
    assert!(activity.contains("invoke('activity_replay', {"));
    assert!(activity.contains("['activity_status_v1', handleStatusNotification]"));
    assert!(activity.contains("['activity_boundary_v1', handleBoundary]"));
    assert!(activity.contains("['activity_batch_v1', handleBatch]"));
    assert!(activity.contains("onEvents(state.events.slice()"));
    assert!(activity.contains("if (state.identityQuarantine) return;"));
    assert!(activity.contains("if (authoritative && state.identityQuarantine)"));
    assert!(activity.contains("payload.identity_generation !== state.identityGeneration"));
    assert!(activity.contains("after: after"));
    assert!(activity.contains("activityBootstrap.start();"));
    let controller_start = activity
        .find("var ACTIVITY_U64_MAX")
        .expect("Activity controller start");
    let controller_end = activity[controller_start..]
        .find("\nvar activityBootstrap =")
        .map(|offset| controller_start + offset)
        .expect("Activity controller end");
    let controller = &activity[controller_start..controller_end];
    assert!(!controller.contains("parseInt("));
    assert!(!controller.contains("BigInt("));
    assert!(!controller.contains("Number("));

    assert!(state.contains("options.required === true"));
    assert!(state.contains("err.code = 'event_bridge_unavailable'"));
    assert!(state.contains("rs-lifecycle-foreground-handled"));
    assert!(
        identity
            .matches(r#""generation": generation.to_string()"#)
            .count()
            >= 3
    );
}

#[test]
fn mobile_native_ownership_and_usb_recovery_remain_closed_and_single_flight() {
    let root = repo_root();
    let native = read_source(root.join("src-tauri/src/mobile_native.rs")).expect("mobile native");
    let supervisor = read_source(root.join(
        "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakPlatformSupervisor.kt",
    ))
    .expect("Android platform supervisor");
    let activity = read_source(
        root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt"),
    )
    .expect("Android main activity");
    let interfaces = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    let shared = read_source(root.join("crates/ratspeak-tauri/src/commands/shared.rs"))
        .expect("shared commands");
    let health = read_source(root.join("dashboard/static/js/health.js")).expect("health js");

    assert!(native.contains("requestUsbPermissionForSelector"));
    assert!(native.contains(r#""(IILjava/lang/String;)V""#));
    assert!(supervisor.contains("@JvmStatic\n    fun requestUsbPermissionForSelector"));
    let on_create = activity
        .split("override fun onCreate(savedInstanceState: Bundle?)")
        .nth(1)
        .expect("MainActivity onCreate");
    assert!(
        on_create.find("RatspeakNativeBridge.initialize(applicationContext)")
            < on_create.find("super.onCreate(savedInstanceState)"),
        "native Application context must exist before Tauri can restore saved BLE"
    );
    assert!(interfaces.contains("pub async fn request_android_usb_permission("));
    assert!(interfaces.contains("selector.serial_number.as_deref()"));
    assert!(interfaces.contains("preflight_android_usb_selector_for_interface"));
    assert!(interfaces.contains("id_interval: cfg_u64(entry, \"id_interval\")"));
    assert!(interfaces.contains("id_callsign: cfg_non_empty_str(entry, \"id_callsign\")"));
    assert!(interfaces.contains("config.id_interval = id_interval;"));
    assert!(interfaces.contains("config.id_callsign = id_callsign.map"));
    assert!(native.contains("requestUsbPermissionForLegacyPath"));
    let runtime = read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime");
    assert!(
        runtime.contains("migrate_android_usb_selectors_for_startup(&state, &config_dir).await")
    );
    assert!(runtime.contains("enforce_android_single_ble_rnode_for_startup(&state, &config_dir)"));
    assert!(runtime.contains("state.wait_for_mobile_platform_bridge().await;"));
    assert!(shared.contains("fields.remove(\"usb_vendor_id\")"));
    assert!(shared.contains("fields.remove(\"usb_product_id\")"));
    assert!(shared.contains("fields.remove(\"usb_serial_number\")"));
    assert!(shared.contains("state.mobile_hardware_state_snapshot()"));
    assert!(health.contains("var _androidUsbResumePermission = null;"));
    assert!(health.contains("return Promise.resolve(false)"));
    assert!(health.contains("_androidUsbResumePermission.cancel("));
    assert!(health.contains("window._onUsbSelectorPermissionResult === ownedCallback"));
    assert!(health.contains("function applyMobileHardwareState(data)"));
    // Ambient USB or Bluetooth state explains only a connection that isn't online.
    let network_view =
        read_source(root.join("dashboard/static/js/network_view.js")).expect("network view");
    assert!(network_view.contains("if (c.status === 'pending') return c.health || 'Connecting…';"));
}

#[test]
fn android_audio_initializes_process_context_before_cpal_access() {
    let root = repo_root();
    let runtime =
        read_source(root.join("crates/ratspeak-runtime/src/voice.rs")).expect("voice runtime");
    let runtime_manifest =
        read_source(root.join("crates/ratspeak-runtime/Cargo.toml")).expect("runtime manifest");

    assert!(runtime_manifest.contains("ndk-context = \"0.1.1\""));
    assert!(runtime.contains("static ANDROID_AUDIO_CONTEXT: OnceLock<"));
    assert!(runtime.contains("ndk_context::initialize_android_context("));
    assert!(runtime.contains(".new_global_ref(application)"));
    // The window library installs the context first; a second initialization panics.
    let initialize = runtime
        .find("fn initialize_android_audio_context()")
        .expect("context initialization");
    let initialize = &runtime[initialize..];
    assert!(
        initialize.find("if android_context_is_installed() {")
            < initialize.find("ndk_context::initialize_android_context("),
        "an installed ndk-context must never be initialized again"
    );

    let call_start = runtime
        .find("async fn start(\n        link_id: [u8; 16]")
        .expect("call audio start");
    let call_start = &runtime[call_start..];
    assert!(
        call_start.find("ensure_android_audio_context()?")
            < call_start.find("let host = cpal::default_host()"),
        "live calls must establish ndk-context before CPAL"
    );

    let memo_start = runtime
        .find("pub(crate) fn start_microphone_capture(")
        .expect("voice memo capture start");
    let memo_start = &runtime[memo_start..];
    assert!(
        memo_start.find("ensure_android_audio_context()?")
            < memo_start.find("let host = cpal::default_host()"),
        "voice memos must establish ndk-context before CPAL"
    );
}

#[test]
fn mobile_memory_pressure_reaches_bounded_attachment_owners_without_webview_authority() {
    let root = repo_root();
    let native = read_source(root.join("src-tauri/src/mobile_native.rs")).expect("mobile native");
    let state =
        read_source(root.join("crates/ratspeak-runtime/src/state.rs")).expect("runtime state");
    let activity = read_source(
        root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt"),
    )
    .expect("Android main activity");
    let bridge = read_source(root.join(
        "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakNativeBridge.kt",
    ))
    .expect("Android native bridge");
    let shell = read_source(root.join("src-tauri/src/lib.rs")).expect("mobile shell");
    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("messaging js");
    let state_js = read_source(root.join("dashboard/static/js/state.js")).expect("state js");

    assert!(activity.contains("override fun onTrimMemory(level: Int)"));
    assert!(activity.contains("RatspeakMobilePolicy.attachmentMemoryPressure(level)"));
    assert!(activity.contains("RatspeakNativeBridge.publishMemoryPressure(it)"));
    assert!(bridge.contains("private external fun nativeMemoryPressure(critical: Boolean)"));
    assert!(native.contains("RatspeakNativeBridge_nativeMemoryPressure"));
    assert!(native.contains("state.handle_attachment_memory_pressure(critical)"));
    assert!(shell.contains("UIApplicationDidReceiveMemoryWarningNotification"));
    assert!(shell.contains("register_ios_memory_warning_observer"));
    assert!(state.contains("Active router\n    /// deliveries retain their exact lease"));
    assert!(lxmf.contains("function handleAttachmentMemoryPressure(critical)"));
    assert!(state_js.contains("RS.listen('attachment_memory_pressure'"));
    assert!(state_js.contains("window.RS.invoke('save_stored_attachment_native'"));
    assert!(bridge.contains("fun saveStoredFile("));
    assert!(activity.contains("FileInputStream(pending.privateFile"));
    assert!(activity.contains("input.copyTo(output, 64 * 1024)"));
}

#[test]
fn transport_mode_defaults_and_auto_policy_are_explicit() {
    let root = repo_root();
    let index = read_source(root.join("dashboard/index.html")).expect("index html");
    let settings_js =
        read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    let modals_js = read_source(root.join("dashboard/static/js/modals.js")).expect("modals js");
    let ui_shared_js =
        read_source(root.join("dashboard/static/js/ui_shared.js")).expect("ui shared js");
    let interfaces_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces source");

    assert!(index.contains(r#"<div class="ui-seg" role="radiogroup" id="transport-mode-seg" aria-label="Relay for other devices"><button type="button" role="radio" aria-checked="false" data-value="auto">Automatic</button>"#));
    assert!(index.contains(r#"aria-checked="true" data-value="off">Off</button>"#));
    assert!(index.contains("Automatic relays on fast connections, never over radio."));
    assert!(ui_shared_js.contains("Enables only on suitable non-LoRa interfaces."));
    assert!(ui_shared_js.contains("RS.ui.setTransportMode = function(elOrId, mode)"));
    assert!(ui_shared_js.contains("RS.ui.applyTransportModePayload"));
    assert!(ui_shared_js.contains("RS.ui.openTransportModeChoice"));
    assert!(ui_shared_js.contains("RS.ui.bindTransportChoice"));
    assert!(ui_shared_js.contains("var previousText = badge ? badge.textContent : '';"));
    assert!(ui_shared_js.contains("badge.textContent = previousText || 'OFF';"));
    assert!(settings_js.contains("function applyTransportModePayload"));
    assert!(settings_js.contains("RS.ui.applyTransportModePayload"));
    assert!(settings_js.contains("RS.ui.setTransportMode(seg, mode)"));
    assert!(
        settings_js.contains(
            "if (ifaces && ifaces.transport) applyTransportModePayload(ifaces.transport);"
        )
    );
    assert!(modals_js.contains("function applyModalTransportModePayload"));
    assert!(modals_js.contains("RS.ui.applyTransportModePayload"));
    assert!(modals_js.contains("RS.ui.bindTransportChoice"));
    assert!(modals_js.contains(
        "if (ifaces && ifaces.transport) applyModalTransportModePayload(ifaces.transport);"
    ));
    assert!(!settings_js.contains("Disables when on cellular or using LoRa."));
    assert!(!modals_js.contains("Disables when on cellular or using LoRa."));

    assert!(interfaces_rs.contains(r#""off".to_string()"#));
    assert!(interfaces_rs.contains("auto_transport_enabled_for_interfaces"));
    assert!(interfaces_rs.contains("PUBLIC_TCP_TRANSPORT_CONNECT_LIMIT_MESSAGE"));
    assert!(interfaces_rs.contains("PUBLIC_TCP_TRANSPORT_ENABLE_LIMIT_MESSAGE"));
    assert!(interfaces_rs.contains("public_tcp_server_id"));
    assert!(interfaces_rs.contains("enabled_public_tcp_server_count"));
    assert!(interfaces_rs.contains("enforce_public_tcp_transport_connect_limit"));
    assert!(interfaces_rs.contains("projected_enabled_public_tcp_server_ids"));
    assert!(interfaces_rs.contains(
        "Relay for other devices can't be turned on while connected to more than 1 public server."
    ));
    assert!(interfaces_rs.contains(
        "Turn off Relay for other devices before connecting to more than 1 public server."
    ));
    // The servers themselves are listed once, in the runtime.
    assert!(interfaces_rs.contains("projected_enabled_public_tcp_server_ids("));
    assert!(interfaces_rs.contains("has_enabled_non_lora_transport_interface"));
    assert!(interfaces_rs.contains("reconcile_auto_transport_after_interface_change"));
    assert!(interfaces_rs.contains("transport_network_type"));
    assert!(interfaces_rs.contains("db::try_set_setting(&p, \"transport_mode\", &mode_for_db)?;"));
    assert!(interfaces_rs.contains("set_transport_mode db task panicked"));
    assert!(interfaces_rs.contains("configured_enabled"));
    assert!(interfaces_rs.contains("suppressed"));
    assert!(
        rust_function_block(&interfaces_rs, "set_transport_mode")
            .contains("network_ownership::require_local_interfaces(&state)")
    );

    let shared_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/shared.rs"))
        .expect("shared source");
    let network_rs = read_source(root.join("crates/ratspeak-tauri/src/commands/network.rs"))
        .expect("network source");
    assert!(shared_rs.contains("hub_interfaces_payload"));
    assert!(shared_rs.contains("persisted_transport_mode"));
    assert!(shared_rs.contains("config_transport_enabled(state)"));
    assert!(shared_rs.contains("\"transport\".to_string()"));
    assert!(shared_rs.contains("reconcile_auto_transport_after_interface_change"));
    assert!(network_rs.contains("hub_interfaces_payload"));

    let runtime_rs =
        read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime source");
    assert!(
        runtime_rs.contains("reconcile_persisted_transport_mode_for_startup(&state, &config_dir);")
    );
    assert!(runtime_rs.contains("fn startup_auto_transport_enabled_for_interfaces"));
}

#[test]
fn android_logcat_output_is_privacy_gated() {
    let root = repo_root();
    let android_root = root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android");
    let mut files = Vec::new();
    collect_files(&android_root, &mut files);

    for path in files {
        if path.extension().and_then(|e| e.to_str()) != Some("kt") {
            continue;
        }
        let rel = path
            .strip_prefix(&root)
            .unwrap_or(&path)
            .display()
            .to_string()
            .replace('\\', "/");
        if rel.ends_with("RatspeakDiagnostics.kt") || rel.ends_with("generated/Logger.kt") {
            continue;
        }
        let source = read_source(&path).expect("kotlin source");
        assert!(
            !source.contains("import android.util.Log"),
            "{rel} must use the gated package-local Log shim"
        );
    }

    let generated_logger =
        read_source(android_root.join("generated/Logger.kt")).expect("generated logger");
    assert!(generated_logger.contains("return RatspeakDiagnostics.enabled()"));

    let gradle = read_source(root.join("src-tauri/gen/android/app/build.gradle.kts"))
        .expect("android app gradle");
    assert!(gradle.contains("patchTauriGeneratedLogger"));
    assert!(gradle.contains("return BuildConfig.DEBUG"));
    assert!(gradle.contains("return RatspeakDiagnostics.enabled()"));
    assert!(gradle.contains("RustWebView.kt deprecation warning is not suppressed"));
    assert!(gradle.contains("WryActivity.kt deprecation warning is not suppressed"));
    assert!(gradle.contains("dependsOn(patchTauriGeneratedLogger)"));
    assert!(gradle.contains("finalizedBy(patchTauriGeneratedLogger)"));
    assert!(gradle.contains("outputs.upToDateWhen { false }"));
}

#[test]
fn dashboard_does_not_embed_development_tools() {
    let mut files = Vec::new();
    collect_files(&repo_root().join("dashboard"), &mut files);
    for file in files {
        assert!(
            !file
                .file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("test_"),
            "frontend tests must stay outside embedded frontendDist: {}",
            file.display()
        );
        if !matches!(
            file.extension().and_then(|s| s.to_str()),
            Some("js" | "mjs")
        ) {
            continue;
        }
        let source = read_source(&file).expect("dashboard source");
        assert!(
            !source.contains("node:http") && !source.contains("http.createServer("),
            "development HTTP server must stay outside embedded frontendDist: {}",
            file.display()
        );
    }
}

#[test]
fn network_ownership_gates_real_commands_and_keeps_credentials_native() {
    let root = repo_root();
    let interfaces = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interface commands");
    for name in [
        "set_transport_mode",
        "pause_interface",
        "resume_interface",
        "add_lora_interface",
        "update_lora_interface",
        "remove_lora_interface",
        "enable_auto_interface",
        "disable_auto_interface",
        "add_tcp_connection",
        "update_tcp_connection",
        "remove_tcp_connection",
        "add_tcp_server",
        "update_tcp_server",
        "remove_tcp_server",
        "add_backbone_connection",
        "update_backbone_connection",
        "remove_backbone_connection",
        "add_backbone_server",
        "update_backbone_server",
        "remove_backbone_server",
    ] {
        assert!(
            rust_function_block(&interfaces, name)
                .contains("network_ownership::require_local_interfaces(&state)"),
            "{name} must enforce ownership in the backend"
        );
    }
    let commands =
        read_source(root.join("crates/ratspeak-tauri/src/commands/network_ownership.rs"))
            .expect("ownership commands");
    assert!(rust_function_block(&commands, "set_network_ownership").contains("tokio::spawn"));
    let runtime = read_source(root.join("crates/ratspeak-runtime/src/network_ownership.rs"))
        .expect("ownership runtime");
    for name in ["apply", "test_connection", "export_access"] {
        assert!(rust_function_block(&runtime, name).contains("require_developer_mode"));
    }
    assert!(rust_function_block(&runtime, "apply").contains("identity_switch_lock.lock().await"));
    assert!(rust_function_block(&runtime, "apply").contains("auto_interface_lock.lock().await"));
    assert!(!rust_function_block(&runtime, "snapshot").contains("rpc_key"));
    let secrets = read_source(root.join("crates/ratspeak-runtime/src/network_secrets.rs"))
        .expect("native secrets");
    assert!(!secrets.contains("db::"));
    assert!(!secrets.contains("set_setting"));
    let shell = read_source(root.join("src-tauri/src/lib.rs")).expect("real Tauri shell");
    for name in [
        "api_network_ownership",
        "test_shared_instance",
        "set_network_ownership",
        "export_shared_access",
        "import_shared_access",
    ] {
        assert!(shell.contains(&format!("network_ownership::{name}")));
    }
}

#[test]
fn apple_generated_native_sources_do_not_emit_direct_logs() {
    let root = repo_root();
    let apple_sources = root.join("src-tauri/gen/apple/Sources");
    let mut files = Vec::new();
    collect_files(&apple_sources, &mut files);

    for path in files {
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
        if !matches!(ext, "swift" | "m" | "mm" | "h") {
            continue;
        }
        let source = read_source(&path).expect("apple native source");
        let rel = path.strip_prefix(&root).unwrap_or(&path).display();
        for disallowed in ["NSLog(", "os_log(", "OSLog(", "print("] {
            assert!(
                !source.contains(disallowed),
                "{rel} must not emit direct native logs"
            );
        }
    }
}

#[test]
fn peer_reachability_uses_uncapped_path_index() {
    let root = repo_root();
    let state = read_source(root.join("dashboard/static/js/state.js")).expect("state js");
    assert!(
        !state.contains("function pathCountSummary"),
        "the old path table is gone"
    );

    // Stats carry the index's revision; the routes travel as deltas or a snapshot.
    let runtime = read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime");
    assert!(!runtime.contains("\"path_index\": path_index"));
    assert!(runtime.contains("\"path_index_revision\": path_index_revision"));
    assert!(runtime.contains("state.emit_to_all(\"path_index_delta\", delta);"));
    assert!(runtime.contains("crate::rns::path_table_ui_snapshot(entries)"));

    // A fold outside the poll, as on an announce, publishes its own delta.
    let announces = read_source(root.join("crates/ratspeak-runtime/src/announce_handlers.rs"))
        .expect("announce handlers");
    assert!(announces.contains("crate::publish_route_fold(state, fold, !entries.is_empty());"));
    let lxmf = read_source(root.join("crates/ratspeak-runtime/src/lxmf.rs")).expect("lxmf");
    assert!(lxmf.contains("pub fn path_index_snapshot(&self)"));
    assert!(lxmf.contains("Some(known) if known == entry => continue,"));
    let system =
        read_source(root.join("crates/ratspeak-tauri/src/commands/system.rs")).expect("system");
    assert!(system.contains("pub async fn get_path_index("));
    let app = read_source(root.join("src-tauri/src/lib.rs")).expect("app");
    assert!(app.contains("ratspeak_tauri::commands::system::get_path_index,"));

    let events = read_source(root.join("dashboard/static/js/tauri_events.js")).expect("events");
    assert!(events.contains("PeersCache.syncPathIndex(data.path_index_revision)"));
    assert!(events.contains("RS.listen('path_index_delta'"));

    let peers = read_source(root.join("dashboard/static/js/peers_cache.js")).expect("peers cache");
    assert!(!peers.contains("lastStats.path_index"));
    assert!(peers.contains("RS.invoke('get_path_index')"));
    assert!(peers.contains("delta.base !== _pathIndexRevision"));
    assert!(peers.contains("pathLookup[h] = pathIndex[h]"));
    assert!(peers.contains("else if (pathTable)"));
    assert!(peers.contains("function pathInfo(hash, service, pathLookup, nowSecs)"));
    assert!(peers.contains("function primaryRouteInfo(messageInfo, voiceInfo)"));
    assert!(peers.contains("entry.telephony_hash"));
    assert!(peers.contains("message_route_label: messageInfo.route_label"));
    assert!(peers.contains("voice_route_label: voiceInfo.route_label"));
    assert!(peers.contains("route_service: primaryInfo.service"));

    // Network shows Active peers and Last announce; the path count stays out of the strip.
    let network_view =
        read_source(root.join("dashboard/static/js/network_view.js")).expect("network view");
    assert!(!network_view.contains("data-live=\"paths\""));
    // Active peers is the Peers view's Active tier, from the same predicate.
    let constants = read_source(root.join("dashboard/static/js/constants.js")).expect("constants");
    assert!(network_view.contains("PeersCache.enriched().filter(RS.peerIsActive).length"));
    assert!(constants.contains("else if (RS.peerIsActive(c)) {"));
}

#[test]
fn peer_connection_labels_name_the_kind_and_the_product() {
    let root = repo_root();
    let details =
        read_source(root.join("dashboard/static/js/peer_details.js")).expect("peer details js");
    // Peers rows end in one word: the live connection kind, or the route when sorted by hops.
    assert!(details.contains("function personRowTrail(peer, sort)"));
    assert!(details.contains(
        "{ lora: 'Radio', ble: 'Bluetooth', tcp: 'Internet', host: 'Internet', local: 'Local' }"
    ));
    // The stats payload is `{ interfaces: [...] }`.
    assert!(details.contains("lastStats.interface_stats.interfaces"));
    assert!(details.contains("? 'Bluetooth Peer' : String(name);"));
    // The About sheet names Bluetooth Peer as the product, like the person views.
    assert!(details.contains("escapeHtml(personConnectionName(peer.iface)"));

    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    assert!(!lxmf.contains("function _peerCompactIfaceLabel(iface)"));
}

#[test]
fn path_resolution_diagnostics_are_not_duplicate_or_stale() {
    let root = repo_root();

    let lxmf = read_source(root.join("crates/ratspeak-runtime/src/lxmf.rs")).expect("lxmf");
    assert!(!lxmf.contains("pub async fn resolve_destination"));
    assert!(lxmf.contains("self.submit_signed(msg).ok()?;"));

    let messaging = read_source(root.join("crates/ratspeak-tauri/src/commands/messaging.rs"))
        .expect("messaging commands");
    assert!(!messaging.contains("TransportMessage::AwaitPath"));
    assert!(!messaging.contains("resolve_before_send"));
    assert!(messaging.contains("hydrate_contact_identity_for_send"));
    assert!(messaging.contains("schedule_announce_after_user_send"));

    let handlers = read_source(root.join("crates/ratspeak-runtime/src/announce_handlers.rs"))
        .expect("announce handlers");
    assert!(handlers.contains("refresh_lxmf_route_cache_and_lookup_iface(state"));
    assert!(
        handlers.contains("mgr.replace_routes_observed_at(entries, std::time::Instant::now())")
    );
    assert!(
        handlers.find("refresh_lxmf_route_cache_and_lookup_iface(state")
            < handlers.find("trigger_outbound_for_delivery_announce"),
        "delivery announce/path-response must refresh route cache before waking outbound"
    );

    let runtime = read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime");
    let runtime_state =
        read_source(root.join("crates/ratspeak-runtime/src/state.rs")).expect("runtime state");
    assert!(runtime_state.contains("\"held_announces\": entry.held_announces"));
    assert!(runtime_state.contains("\"burst_active\": entry.burst_active"));
    // Pacing reaches Activity as one start and one end row per spell, never per held count.
    assert!(runtime.contains("pacing.observe(&s, rns_link::clock::ContinuousInstant::now())"));
    assert!(runtime.contains("PollActivityObservation::AnnouncePacing(change)"));
    assert!(
        runtime
            .contains("for change in pacing.close_all(rns_link::clock::ContinuousInstant::now())")
    );
    assert!(!runtime.contains("PollActivityObservation::AnnouncesHeld"));
    assert!(runtime.contains("for observation in activity_observations"));
    assert!(runtime.contains("record_poll_activity(&state, poll_activity_origin, observation)"));

    // The canonical payload in state.rs is the only interface-row producer.
    let rns = read_source(root.join("crates/ratspeak-runtime/src/rns.rs")).expect("rns");
    assert!(!rns.contains("\"held_announces\": s.held_announces"));

    let network =
        read_source(root.join("crates/ratspeak-tauri/src/commands/network.rs")).expect("network");
    assert!(network.contains("dest_hash = dest_hash.to_ascii_lowercase();"));
    assert!(network.contains("async fn ingress_path_diagnostics"));
    assert!(
        network
            .contains("emit_ingress_diagnostics_snapshot(state.inner(), diagnostics_fence).await;")
    );
    assert!(network.contains("\"interfaces_holding_announces\""));
    assert!(network.contains("announce_pacing::pacing_connections(&entries)"));
    assert!(!network.contains("RnsAnnounceTransition::Held"));
}

#[test]
fn announce_observers_use_exact_owned_subscriptions() {
    let handlers =
        read_source(repo_root().join("crates/ratspeak-runtime/src/announce_handlers.rs"))
            .expect("announce handlers");

    assert!(handlers.contains("subscribe_announces_with_capacity("));
    assert!(handlers.contains("subscription.dropped_events()"));
    assert!(handlers.contains("subscription.close().await"));
    assert!(!handlers.contains("RegisterAnnounceHandler"));
    assert!(!handlers.contains("DeregisterAnnounceHandler"));
}

#[test]
fn conversation_header_presence_uses_peer_cache_status() {
    let root = repo_root();
    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");

    // Presence is when the peer was last heard (the peer cache), the kit's tiers.
    assert!(lxmf.contains("function _applyChatHeaderPresence()"));
    assert!(lxmf.contains("var peer = _peerInfo(lxmfActiveContact);"));
    assert!(lxmf.contains("var statusHtml = _peerHeaderStatusHtml(peer);"));
    assert!(lxmf.contains("escapeHtml(RS.kit.time.lastHeard(peer.last_seen))"));
    assert!(lxmf.contains(
        "var tier = peer && peer.last_seen ? RS.kit.presenceFor(peer.last_seen) : 'older';"
    ));
    assert!(
        lxmf.contains(
            "return { tier: RS.kit.rowPresence(peer.last_seen), heard: peer.last_seen };"
        )
    );
    // Under the name: only when they were last heard; never the address or the route.
    assert!(!lxmf.contains("escapeHtml(RS.kit.hash.short(lxmfActiveContact))"));
    assert!(!lxmf.contains("peer.route_label"));
    assert!(lxmf.contains("_refreshRenderedConversationPresence();"));
    assert!(
        !lxmf.contains("statusOnline") && !lxmf.contains("_peerPresenceClass"),
        "conversation header presence must not be derived from route/path state"
    );
}

#[test]
fn peer_spammer_names_are_ui_suppressed_not_user_blocked() {
    let root = repo_root();
    let peers = read_source(root.join("dashboard/static/js/peers_cache.js")).expect("peers cache");
    assert!(peers.contains("function _isSuppressedPeerDisplayName(displayName)"));
    assert!(peers.contains("/meshtastic/i.test(name)"));
    assert!(peers.contains("/^![a-f0-9]{8}$/i.test(name)"));
    assert!(peers.contains("/^[a-f0-9]{8}$/i.test(name)"));
    assert!(peers.contains("var BARE_HEX_CLUSTER_MIN = 3"));
    assert!(peers.contains("function _hasKnownPeerEvidence(entry)"));
    assert!(peers.contains("_hasConversationWith(entry.hash)"));
    assert!(peers.contains("entry.is_contact || _supportsRatspeakFeatures(entry)"));
    assert!(peers.contains("services.indexOf('lxst.telephony') !== -1"));
    assert!(peers.contains("var _hideKnownSpamPeers = true"));
    assert!(peers.contains("function setHideKnownSpamPeers(enabled)"));
    assert!(peers.contains("if (_isSuppressedPeerEntry(_cache[h], context)) continue;"));
    assert!(peers.contains("_isSuppressedPeerEntry(entry, _visibilityContext()) ? null : entry"));
    assert!(peers.contains("function visibilityContextChanged()"));

    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("lxmf js");
    assert!(lxmf.contains("PeersCache.visibilityContextChanged();"));

    let health = read_source(root.join("dashboard/static/js/health.js")).expect("health js");
    assert!(health.contains("var peers = PeersCache.enriched();"));

    let index = read_source(root.join("dashboard/index.html")).expect("dashboard index");
    assert!(index.contains("Hide known spam peers"));
    assert!(index.contains("Hides bridge-style IDs you haven’t saved or messaged."));
    assert!(index.contains(
        "id=\"settings-hide-known-spam-peers-toggle\" aria-labelledby=\"settings-hide-known-spam-peers-toggle-label\" aria-describedby=\"settings-hide-known-spam-peers-toggle-desc\" checked"
    ));

    let settings = read_source(root.join("dashboard/static/js/settings.js")).expect("settings js");
    assert!(
        !settings.contains("_isSuppressedPeerDisplayName"),
        "the classifier must stay centralized in PeersCache"
    );
    assert!(settings.contains("set_hide_known_spam_peers"));
    assert!(settings.contains("PeersCache.setHideKnownSpamPeers"));
    assert!(settings.contains("renderDashboardPeersList()"));

    let interfaces = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("interfaces commands");
    assert!(interfaces.contains("pub async fn set_hide_known_spam_peers"));
    assert!(interfaces.contains("\"hide_known_spam_peers\""));
    assert!(interfaces.contains(".is_none_or(|value| value != \"false\")"));

    let tauri_lib = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri lib");
    assert!(tauri_lib.contains("set_hide_known_spam_peers"));
}

#[test]
fn peers_are_filtered_to_ratspeak_actionable_services() {
    let root = repo_root();
    let peers = read_source(root.join("dashboard/static/js/peers_cache.js")).expect("peers cache");
    assert!(peers.contains("function _hasSupportedPeerService(entry)"));
    assert!(peers.contains("services.indexOf('lxmf.delivery') !== -1"));
    assert!(peers.contains("services.indexOf('lxst.telephony') !== -1"));
    assert!(peers.contains("telephony_hash"));
    assert!(peers.contains("supports_lxst_call"));

    let core_types =
        read_source(root.join("crates/ratspeak-core/src/types.rs")).expect("core types");
    assert!(core_types.contains("pub const LXMF_DELIVERY_APP_NAME: &str = \"lxmf.delivery\";"));

    let db = read_source(root.join("crates/ratspeak-db/src/db.rs")).expect("db");
    assert!(db.contains(
        "pub const PEER_SERVICE_LXMF_DELIVERY: &str = ratspeak_core::LXMF_DELIVERY_APP_NAME;"
    ));
    assert!(db.contains("pub const PEER_SERVICE_LXST_TELEPHONY: &str = \"lxst.telephony\";"));
    assert!(db.contains("fn peer_service_filter_sql(column: &str) -> String"));

    let handlers = read_source(root.join("crates/ratspeak-runtime/src/announce_handlers.rs"))
        .expect("handlers");
    assert!(handlers.contains("pub async fn spawn_lxst_telephony_handler"));
    assert!(handlers.contains("const LXST_TELEPHONY_ASPECT: &str = \"lxst.telephony\";"));
    assert!(handlers.contains("Destination::hash_from_name_and_identity(LXMF_DELIVERY_APP_NAME"));
    assert!(handlers.contains("db::PEER_SERVICE_LXST_TELEPHONY"));

    let runtime = read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime");
    assert!(runtime.contains("pub fn telephony_hash_for_identity_hex"));
    assert!(
        runtime.contains("\"telephony_hash\": telephony_hash_for_identity_hex(&r.identity_hash)")
    );

    let tauri_peers =
        read_source(root.join("crates/ratspeak-tauri/src/commands/peers.rs")).expect("peers cmd");
    assert!(tauri_peers.contains(
        "\"telephony_hash\": ratspeak_runtime::telephony_hash_for_identity_hex(&r.identity_hash)"
    ));
}

#[test]
fn network_view_hides_shared_instance_internal_interfaces() {
    let health = read_source(repo_root().join("dashboard/static/js/health.js")).expect("health js");
    assert!(health.contains(
        "role === 'local_client' || role === 'shared_instance_peer' || role === 'shared_server'"
    ));
    assert!(health.contains(
        "role === 'shared_instance_peer' || role === 'shared_server' || role === 'local_client'"
    ));
    assert!(!health.contains("if (role === 'shared_server') return 'host';"));
    assert!(!health.contains("if (role === 'shared_instance_peer') return 'tcp';"));
}

#[test]
fn interface_warning_statuses_use_plain_text() {
    let root = repo_root();
    let health = read_source(root.join("dashboard/static/js/health.js")).expect("health js");
    assert!(health.contains("connecting: 'Connecting'"));
    assert!(health.contains("reconnecting: 'Waiting for radio'"));
    // A connection that needs attention reads as plain text beside a warning dot.
    let network_view =
        read_source(root.join("dashboard/static/js/network_view.js")).expect("network view");
    assert!(network_view.contains("dot('warning') + esc(rowStatus(c))"));
    assert!(network_view.contains("if (c.status === 'pending') return c.health || 'Connecting…';"));
    assert!(!network_view.contains("conn-iface-pill"));
}

#[test]
fn propagated_send_paths_run_relay_readiness_preflight() {
    let root = repo_root();
    let propagation = read_source(root.join("crates/ratspeak-runtime/src/propagation.rs"))
        .expect("propagation source");
    assert!(propagation.contains("Stops active client sync state"));
    assert!(!propagation.contains("In-flight sync drains"));

    let messaging = read_source(root.join("crates/ratspeak-tauri/src/commands/messaging.rs"))
        .expect("messaging commands");
    let shared = read_source(root.join("crates/ratspeak-tauri/src/commands/shared.rs"))
        .expect("shared command helpers");
    let announce_handlers =
        read_source(root.join("crates/ratspeak-runtime/src/announce_handlers.rs"))
            .expect("announce handlers");
    for fn_name in [
        "send_lxmf_message",
        "send_reaction",
        "send_lxmf_reply",
        "send_lxmf_propagated",
    ] {
        let marker = format!("pub async fn {fn_name}");
        let start = messaging.find(&marker).expect("send function exists");
        let rest = &messaging[start..];
        let next = rest.find("\n#[tauri::command]").unwrap_or(rest.len());
        let body = &rest[..next];
        assert!(
            body.contains("ensure_propagation_ready_for_send("),
            "{fn_name} must not bypass propagation relay readiness checks"
        );
    }
    let attachment_helper = messaging
        .split("async fn queue_prepared_attachment")
        .nth(1)
        .and_then(|source| source.split("\n#[tauri::command]").next())
        .expect("shared attachment queue helper");
    assert!(attachment_helper.contains("ensure_propagation_ready_for_send("));
    assert!(messaging.contains("destination_identity_known(state, dest_hash)"));
    assert!(messaging.contains("Recipient identity key is not known yet"));
    assert!(shared.contains("hydrate_contact_identity_for_send"));
    assert!(shared.contains("db::get_contact(&p, &dest_for_db, &identity_id)"));
    assert!(shared.contains("mgr.update_remote_identity(&dest_hash, &public_key)"));
    assert!(
        announce_handlers
            .contains("trigger_outbound_for_delivery_announce(event.destination_hash)")
    );
    assert!(announce_handlers.contains("trigger_outbound_for_propagation_node_announce("));
    assert!(announce_handlers.contains("state.lxmf_notify.notify_one()"));

    let games = read_source(root.join("crates/ratspeak-tauri/src/commands/games.rs"))
        .expect("game commands");
    for fn_name in ["send_game_action", "resend_last_game_action"] {
        let marker = format!("pub async fn {fn_name}");
        let start = games.find(&marker).expect("game send function exists");
        let rest = &games[start..];
        let next = rest.find("\n#[tauri::command]").unwrap_or(rest.len());
        let body = &rest[..next];
        assert!(
            body.contains("ensure_propagation_ready_for_send("),
            "{fn_name} must not bypass propagation relay readiness checks"
        );
    }
}

#[test]
fn offline_inbox_auto_settings_use_ratspeak_node_preference() {
    let root = repo_root();
    let propagation_js =
        read_source(root.join("dashboard/static/js/propagation.js")).expect("propagation js");
    let settings_html = read_source(root.join("dashboard/index.html")).expect("dashboard html");
    let network_commands = read_source(root.join("crates/ratspeak-tauri/src/commands/network.rs"))
        .expect("network commands");

    assert!(propagation_js.contains("args.favorStatic = !!opts.favor_static"));
    assert!(network_commands.contains("favorStatic: Option<bool>"));
    assert!(propagation_js.contains("function inboxCardState(status, nowMs)"));
    assert!(
        !settings_html.contains("settings-relay-status"),
        "the card is the only Offline Inbox status"
    );
    assert!(propagation_js.contains("if (mode === 'manual')"));
    assert!(propagation_js.contains("<span class=\"ui-prop-label\">Inbox address</span>"));
    assert!(propagation_js.contains("RS.kit.hash.copy(hash, { noun: 'Inbox address' })"));
    assert!(!propagation_js.contains("Connecting..."));
    assert!(!settings_html.contains("Relay Node"));
    assert!(settings_html.contains("Offline Inbox"));
    assert!(propagation_js.contains("beginRelayRefresh(RELAY_REFRESH_WATCHDOG_MS)"));
    assert!(propagation_js.contains("finishRelayRefresh()"));
    assert!(propagation_js.contains("clearRelayRefreshWatchdog()"));
    assert!(network_commands.contains("propagation::request_relay_path(&st, node).await"));
    assert!(
        network_commands.contains("crate::propagation::request_relay_path(&state, node).await")
    );
    assert!(network_commands.contains("ensure_relay_ready_for_send(&state).await"));
}

#[test]
fn lxmf_tick_runs_blocking_work_off_async_runtime() {
    let root = repo_root();
    let runtime =
        read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime source");
    let lxmf = read_source(root.join("crates/ratspeak-runtime/src/lxmf.rs")).expect("lxmf source");

    assert!(runtime.contains("tokio::task::spawn_blocking(move ||"));
    // Match the call rather than its line layout so `cargo fmt` cannot break
    // this source contract by wrapping the receiver onto a preceding line.
    let tick_call = runtime
        .split("tick_with_auto_propagation_download_ready(")
        .nth(1)
        .expect("the tick call");
    assert!(
        tick_call
            .trim_start()
            .starts_with("auto_inbox_download_ready")
    );
    // A panic in the tick is caught and messaging restarts; it is never skipped.
    assert!(runtime.contains("std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {"));
    assert!(runtime.contains("recover_lxmf_after_panic(&tick_state, \"tick panic\")"));
    assert!(lxmf.contains("OutboundAction::Failed(message) =>"));
    assert!(lxmf.contains("try_auto_propagation_fallback("));
    assert!(lxmf.contains("fn fail_expired_outbound("));
    assert!(lxmf.contains("Do not reinterpret expiry as an"));
    assert!(lxmf.contains("attempt_exhausted_outbound_surfaces_failed_state"));
    assert!(lxmf.contains("expired_auto_live_send_does_not_fall_back_to_offline_inbox"));
}

#[test]
fn voice_memos_share_lxst_capture_and_use_first_class_lxmf_audio() {
    let root = repo_root();
    let memo = read_source(root.join("crates/ratspeak-runtime/src/voice_memo.rs"))
        .expect("voice memo runtime");
    let voice =
        read_source(root.join("crates/ratspeak-runtime/src/voice.rs")).expect("voice runtime");
    let commands = read_source(root.join("crates/ratspeak-tauri/src/commands/voice.rs"))
        .expect("voice commands");
    let messaging = read_source(root.join("dashboard/static/js/lxmf.js")).expect("messaging js");
    let messaging_commands =
        read_source(root.join("crates/ratspeak-tauri/src/commands/messaging.rs"))
            .expect("messaging commands");
    let contact_commands = read_source(root.join("crates/ratspeak-tauri/src/commands/contacts.rs"))
        .expect("contact commands");
    let tauri = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri entrypoint");
    let system = read_source(root.join("crates/ratspeak-tauri/src/commands/system.rs"))
        .expect("system commands");
    let state_js = read_source(root.join("dashboard/static/js/state.js")).expect("state js");
    let shared_ui = read_source(root.join("dashboard/static/js/ui_shared.js")).expect("shared ui");
    let voice_memos =
        read_source(root.join("dashboard/static/js/voice_memos.js")).expect("voice memo js");
    let android = read_source(
        root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt"),
    )
    .expect("android activity");
    let android_memo_audio = read_source(root.join(
        "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakVoiceMemoAudio.kt",
    ))
    .expect("android memo audio");
    let android_voice_audio = read_source(root.join(
        "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakVoiceAudio.kt",
    ))
    .expect("android voice output");
    let android_service =
        read_source(root.join(
            "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakService.kt",
        ))
        .expect("android service");
    let ios_audio = read_source(root.join("crates/ratspeak-runtime/src/platform_ios.rs"))
        .expect("ios audio session");

    assert!(memo.contains("const PROFILE: Profile = Profile::QualityMedium"));
    assert!(memo.contains("crate::voice::start_memo_microphone_capture("));
    assert!(voice.contains("pub(crate) fn start_microphone_capture"));
    assert!(voice.contains("MICROPHONE_CAPTURE_RETRY_DELAYS"));
    assert!(memo.contains("RECORDING_STOP_DRAIN_TIMEOUT"));
    assert!(memo.contains("drain_capture_before_stream_stop("));
    assert!(memo.contains("pad_recording_to_minimum_duration("));
    assert!(memo.contains("VOICE_MEMO_MIN_DURATION_MS: u32 = 1_000"));
    assert!(memo.contains("MINIMUM_END_TRIM_48K"));
    assert!(voice.contains("MICROPHONE_CONFIG_ATTEMPT_LIMIT"));
    assert!(voice.contains("fn select_input_configs("));
    assert!(voice.contains("android_microphone_candidate_sample_rates"));
    assert!(voice.contains("ANDROID_MICROPHONE_NATIVE_SAMPLE_RATES"));
    assert!(voice.contains("host.input_devices()"));
    assert!(voice.contains("pub fn reserve_call_audio"));
    assert!(voice.contains("pub fn release_call_audio"));
    let hangup = voice
        .split("pub async fn hangup")
        .nth(1)
        .and_then(|source| source.split("pub async fn reject").next())
        .expect("hangup implementation");
    assert_eq!(
        hangup.matches("release_call_audio").count(),
        1,
        "hangup may release an orphaned reservation when the service is absent, \
         but successful signalling must wait for LXST's terminal event"
    );
    assert!(memo.contains("call_audio_reserved"));
    assert!(memo.contains("_platform_audio_session"));
    assert!(memo.contains(
        "VOICE_MEMO_MAX_GENERATED_OGG_BYTES < rns_protocol::resource::MAX_EFFICIENT_SIZE"
    ));
    assert!(memo.contains("pub fn parse_recording_session_id"));
    assert!(memo.contains("pub fn parse_playback_lease_id"));
    assert!(memo.contains("take_matching_recording(state, session_id)"));
    assert!(memo.contains("command_tx: mpsc::Sender<PlaybackCommand>"));
    assert!(memo.contains("runtime.block_on(drive_native_playback("));
    assert!(memo.contains("struct NativeVoiceMemoSource"));
    assert!(memo.contains("NATIVE_PLAYBACK_REFILL_TARGET_MS"));
    assert!(voice.contains("VOICE_MEMO_OUTPUT_BUFFER_MS"));
    assert!(voice.contains("FiniteAudioOutput::bounded(max_samples)"));
    assert!(voice.contains(".try_lock()"));
    assert!(commands.contains("VOICE_MEMO_START_UNAVAILABLE"));
    assert!(commands.contains("crate::voice_memo::cancel_recording(&app_state)"));
    assert!(commands.contains("let playback = tokio::task::spawn_blocking(move || {"));
    assert!(commands.contains("pub session_id: String"));
    assert!(commands.contains("pub lease_id: String"));
    assert!(commands.contains("read_bounded_voice_memo"));
    assert!(commands.contains(".take((crate::voice_memo::VOICE_MEMO_MAX_AUDIO_BYTES as u64) + 1)"));
    assert!(commands.contains("voice_memo_decode_lock.lock().await"));
    assert!(commands.contains("pub async fn send_lxmf_voice_message("));
    assert!(commands.contains("begin_attachment_staging("));
    assert!(commands.contains("take_retryable_attachment_staging(&args.staging_token)"));
    assert!(commands.contains("state.restore_attachment_staging(clip)"));
    assert!(commands.contains("fence.identity_session_generation()"));
    assert!(commands.contains("begin_lxmf_client_send(&state, client_msg_id.as_ref())"));
    assert!(commands.contains("VOICE_MEMO_MAX_GENERATED_OGG_BYTES"));
    assert!(
        commands
            .contains("crate::voice_memo::inspect_voice_memo_format(&inspection_bytes, format)")
    );
    assert!(commands.contains("crate::commands::messaging::queue_prepared_audio("));
    assert!(messaging_commands.contains("AudioMessageRequest"));
    assert!(
        messaging_commands
            .contains("send_audio_message_with_preference_report(AudioMessageRequest")
    );
    let voice_send = messaging
        .split("function sendLxmfVoiceMemo(")
        .nth(1)
        .and_then(|source| source.split("window.sendLxmfVoiceMemo").next())
        .expect("voice-message send function");
    assert!(voice_send.contains("RS.invoke('send_lxmf_voice_message'"));
    assert!(voice_send.contains("voiceDraft.staging_token"));
    assert!(!voice_send.contains("send_lxmf_with_staged_attachment"));
    assert!(!voice_send.contains("begin_attachment_stage"));
    assert!(!voice_send.contains("append_attachment_stage"));
    assert!(!voice_send.contains("data_base64"));
    assert!(!commands.contains(".lxvm"));
    assert!(!messaging_commands.contains(".lxvm"));
    assert!(!messaging.contains(".lxvm"));
    assert!(!voice_memos.contains(".lxvm"));
    assert!(messaging.contains(
        "msg.audio && window.RS && RS.voiceMemos ? RS.voiceMemos.renderAudio(msg.audio, msg)"
    ));
    assert!(voice_memos.contains("Number(audio && audio.mode) === 0x10"));
    assert!(voice_memos.contains("var unsupported = !isAudio(audio) || audio.supported === false"));
    assert!(voice_memos.contains("data-audio-supported"));
    assert!(voice_memos.contains("Array.from({ length: BAR_COUNT }, function() { return 0; })"));
    assert!(voice_memos.contains("result && String(result.staging_token || '')"));
    assert!(voice_memos.contains("Record it again to retry."));
    assert!(messaging.contains("_conversationOwnerIsCurrent(sendOwner)"));
    assert!(messaging.contains("_cancelStagedAttachmentToken(stageToken)"));
    assert!(messaging.contains("_conversationOwnerIdentityIsCurrent(sendOwner)"));
    assert!(messaging.contains("msg.source = _canonicalConversationHash(msg.source)"));
    assert!(messaging.contains("msg.destination = _canonicalConversationHash(msg.destination)"));
    assert!(
        messaging_commands.contains("sanitize_text(&args.dest_hash, 128).to_ascii_lowercase()")
    );
    assert!(messaging_commands.contains("sanitize_text(&hash, 128).to_ascii_lowercase()"));
    assert!(contact_commands.contains("sanitize_text(&args.hash, 128).to_ascii_lowercase()"));
    assert!(messaging.contains("_voiceCancelMemoForCall().then(function()"));
    assert!(state_js.contains("function _rsNativeMicrophonePermission(audio)"));
    assert!(shared_ui.contains("RS.composer.dismissForReplacement"));
    assert!(voice_memos.contains("window.addEventListener('pagehide'"));
    assert!(!voice_memos.contains("startVoiceMemoAudioSession"));
    assert!(voice_memos.contains("recordingStartRetirement = pendingStart"));
    assert!(voice_memos.contains(
        "if (!eventSessionId || !recordingSessionId || eventSessionId !== recordingSessionId) return;"
    ));
    assert!(voice_memos.contains("if (recorderState === 'stopping') return;"));
    assert!(
        voice_memos
            .contains("(recorderState !== 'recording' && recorderState !== 'paused')) return;")
    );
    assert!(voice_memos.contains("cacheGeneration !== mediaCacheGeneration"));
    assert!(voice_memos.contains("var DRAFT_PLAYBACK_PREFIX = '__voice_memo_draft__:';"));
    assert!(voice_memos.contains("draftPlaybackKey = createDraftPlaybackKey(result);"));
    assert!(voice_memos.contains("evictPlaybackKey(retiringPlaybackKey);"));
    assert!(voice_memos.contains("retiredPlaybackKeys[key]"));
    assert!(voice_memos.contains("var permissionOnly = recorderState === 'requesting_permission'"));
    assert!(voice_memos.contains("discardRecording({ report: !permissionOnly });"));
    assert!(voice_memos.contains("var token = ++draftExpirySequence"));
    assert!(voice_memos.contains("leaseId = stoppingLease"));
    assert!(voice_memos.contains("nativeMobilePlaybackByLease[stoppingLease] = handle"));
    assert!(voice_memos.contains("playbackAttemptIsCurrent(coordinator, audio)"));
    assert!(voice_memos.contains("handleAudioInterruption"));
    assert!(voice_memos.contains("RS.audioPlayback.ensure({ installUnlock: true })"));
    assert!(voice_memos.contains("RS.invoke('voice_memo_playback_start'"));
    assert!(voice_memos.contains("'voice_memo_playback_session_stop'"));
    assert!(voice_memos.contains("return createNativeMobilePlayback(item)"));
    assert!(voice_memos.contains("return createMediaPlayback(item)"));
    // Desktop playback is a blob: URL; without media-src the CSP falls back to default-src 'self'.
    assert!(voice_memos.contains("URL.createObjectURL(new Blob([item.wavBytes]"));
    let tauri_conf: serde_json::Value = serde_json::from_str(
        &read_source(root.join("src-tauri/tauri.conf.json")).expect("tauri conf"),
    )
    .expect("tauri conf json");
    let csp = tauri_conf["app"]["security"]["csp"].as_str().expect("csp");
    assert!(csp.contains("media-src 'self' blob:"), "{csp}");
    assert!(voice_memos.contains("classes = ['is-recorded']"));
    assert!(voice_memos.contains("classes.push('is-live')"));
    assert!(voice_memos.contains("class=\"is-empty\""));
    assert!(voice_memos.contains("function setPlaybackWaveformProgress("));
    assert!(voice_memos.contains("'--voice-playback-unplayed'"));
    assert!(voice_memos.contains("updatePreviewPlaybackProgress(fraction)"));
    assert!(voice_memos.contains("function renderCoordinatorProgress("));
    assert!(voice_memos.contains("preview: true"));
    assert!(voice_memos.contains("function armPlaybackWatchdog("));
    assert!(voice_memos.contains("earlyNativePlaybackEvents[startedLease]"));
    assert!(voice_memos.contains("Try voice message preview again"));
    assert!(voice_memos.contains("typeof isIOS === 'function' && isIOS()"));
    assert!(!voice_memos.contains("voice-memo-player-speed"));
    assert!(!voice_memos.contains("playbackSpeed"));
    let call_handoff = voice_memos
        .split("function cancelForCall()")
        .nth(1)
        .and_then(|source| source.split("function handleAudioInterruption()").next())
        .expect("voice memo call handoff");
    let stop_playback = call_handoff
        .find("stopAnyPlayback().then")
        .expect("call handoff stops memo playback");
    let idle_branch = call_handoff
        .find("if (recorderState === 'idle')")
        .expect("call handoff handles an idle recorder");
    assert!(stop_playback < idle_branch);
    assert!(system.contains("mobile_background_voice_memo_cancel_failed"));
    assert!(!android.contains("startVoiceMemoAudioSession"));
    assert!(android_memo_audio.contains("AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE"));
    assert!(android_memo_audio.contains("MODE_IN_COMMUNICATION"));
    assert!(
        android_memo_audio
            .contains("fun startForSession(context: Context, sessionToken: String): Int")
    );
    assert!(android_memo_audio.contains("START_BUSY"));
    assert!(android_memo_audio.contains("fun startPlaybackForSession("));
    assert!(android_memo_audio.contains("fun stopPlaybackForSession("));
    assert!(android_memo_audio.contains("AudioAttributes.USAGE_MEDIA"));
    assert!(android_voice_audio.contains("fun startVoiceMemoPlayback("));
    assert!(android_voice_audio.contains("fun playbackHeadFrames(): Long"));
    assert!(
        android_memo_audio
            .contains("fun stopForSession(context: Context, sessionToken: String): Boolean")
    );
    assert!(android_service.contains("setMicrophoneCaptureActive"));
    assert!(android_service.contains("FOREGROUND_SERVICE_TYPE_MICROPHONE"));
    assert!(ios_audio.contains("AVAudioSessionCategoryPlayAndRecord"));
    assert!(ios_audio.contains("AVAudioSessionModeVoiceChat"));
    assert!(ios_audio.contains("AVAudioSessionCategoryPlayback"));
    assert!(ios_audio.contains("AVAudioSessionModeDefault"));
    assert!(ios_audio.contains("VOICE_MEMO_PLAYBACK_SESSION_ACTIVE"));
    assert!(ios_audio.contains("compare_exchange(lease_id, 0"));
    for command in [
        "voice_memo_start",
        "voice_memo_status",
        "voice_memo_pause",
        "voice_memo_stop",
        "voice_memo_cancel",
        "send_lxmf_voice_message",
        "voice_memo_playback_start",
        "voice_memo_playback_session_stop",
        "voice_memo_decode_data",
        "voice_memo_decode_stored",
        "voice_memo_inspect_stored",
    ] {
        assert!(tauri.contains(&format!("commands::voice::{command}")));
    }
}

#[test]
fn bundled_ratspeak_propagation_nodes_are_destination_hashes_with_sync_hub_priority() {
    let root = repo_root();
    let nodes = read_source(root.join("crates/ratspeak-db/nodes.json")).expect("nodes json");
    let propagation = read_source(root.join("crates/ratspeak-runtime/src/propagation.rs"))
        .expect("propagation source");
    let announce_handlers =
        read_source(root.join("crates/ratspeak-runtime/src/announce_handlers.rs"))
            .expect("announce handlers");

    assert!(nodes.contains("deadbeefbadfceeae39c1aceb911e205"));
    assert!(nodes.contains("\"role\": \"sync_hub\""));
    assert!(nodes.contains("\"priority\": 0"));
    assert!(propagation.contains("registry_static_priority(favor_static && is_static"));
    assert!(propagation.contains("favor_static_prefers_sync_hub_over_lower_hop_static_node"));
    assert!(propagation.contains("static_probe_goal_satisfied_by_active"));
    assert!(
        propagation.contains("secondary_ratspeak_node_does_not_stop_sync_hub_background_probe")
    );
    assert!(propagation.contains("const STATIC_STARTUP_PROBE_BUDGET: usize = 1"));
    assert!(propagation.contains("static_probe_prefers_sync_hub_first"));
    assert!(announce_handlers.contains("let hash_hex = hex::encode(event.destination_hash);"));
    assert!(announce_handlers.contains("mgr.router"));
    assert!(announce_handlers.contains("mgr.update_lxmf_announce_app_data("));
    assert!(announce_handlers.contains("LXMF_PROPAGATION_APP_NAME"));
}

#[test]
fn public_channels_are_adult_gated_reportable_and_link_to_public_policies() {
    let root = repo_root();
    let db = read_source(root.join("crates/ratspeak-db/src/db.rs")).expect("database source");
    let runtime = read_source(root.join("crates/ratspeak-runtime/src/channels.rs"))
        .expect("channels runtime");
    let commands = read_source(root.join("crates/ratspeak-tauri/src/commands/channels.rs"))
        .expect("channels commands");
    let interfaces = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("settings commands");
    let channels =
        read_source(root.join("dashboard/static/js/channels.js")).expect("channels frontend");
    let channels_css =
        read_source(root.join("dashboard/static/css/09-channels.css")).expect("channels styles");
    let nav = read_source(root.join("dashboard/static/js/nav.js")).expect("navigation frontend");
    let legal = read_source(root.join("dashboard/static/js/legal_documents.js"))
        .expect("offline legal documents");
    let index = read_source(root.join("dashboard/index.html")).expect("dashboard entrypoint");
    let state = read_source(root.join("dashboard/static/js/state.js")).expect("shared frontend");
    let tauri = read_source(root.join("src-tauri/src/lib.rs")).expect("tauri entrypoint");
    let android = read_source(
        root.join("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt"),
    )
    .expect("android activity");

    assert!(db.contains("PUBLIC_CHANNEL_CONSENT_VERSION: u16 = 2"));
    assert!(db.contains("PUBLIC_CHANNEL_CONSENT_ACCEPTED_AT_SETTING"));
    assert!(runtime.contains("has_current_public_channel_consent"));
    assert!(runtime.contains("hub.desired_connected = false"));
    assert!(runtime.contains("room.desired_joined = false"));
    assert!(commands.contains("require_public_channel_consent"));
    for command in ["connect_channel_hub", "join_channel"] {
        let block = rust_function_block(&commands, command);
        assert!(block.contains("require_public_channel_consent"));
    }
    assert!(interfaces.contains("adult_confirmed: bool"));
    assert!(interfaces.contains("independent_hubs_understood: bool"));
    assert!(interfaces.contains("policies_accepted: bool"));
    assert!(interfaces.contains("db::try_set_settings"));

    for copy in [
        "Public channels",
        "I am 18 or older.",
        "By continuing, you agree to the Terms and Community Guidelines.",
        "public channels may contain content from people Ratspeak does not control",
    ] {
        assert!(channels.contains(copy));
    }
    assert!(channels.contains("policiesAccepted: true"));
    assert!(!channels.contains("var policiesAccepted = acknowledgement"));
    assert!(channels.contains(
        "['Privacy', 'privacy'],\n            ['Terms', 'terms'],\n            ['Guidelines', 'guidelines'],\n            ['Support', 'support']"
    ));
    assert!(channels.contains("separator.textContent = '·';"));
    assert!(channels_css.contains(".channel-consent-policy-separator"));
    for url in [
        "https://ratspeak.org/privacy.html",
        "https://ratspeak.org/terms.html",
        "https://ratspeak.org/community-guidelines.html",
        "https://ratspeak.org/support.html",
    ] {
        assert!(legal.contains(url));
    }
    assert!(legal.contains("version: '2026-11-08'"));
    assert!(legal.contains("Available offline"));
    assert!(legal.contains("function openDocument(documentId)"));
    assert!(legal.contains("View current version online"));
    assert!(legal.contains("Ratspeak does not currently operate a public channel hub."));
    assert!(legal.contains("Network blackholing may also be available for known identities."));
    assert!(legal.contains("Violence and targeted harm"));
    assert!(legal.contains("Abuse and exploitation"));
    for stale in [
        "Child sexual abuse and exploitation:",
        "Sexual exploitation and abuse:",
        "We prioritize child safety",
        "Do not attach child sexual abuse material",
        "exploit, endanger, sexualize, groom, or solicit a child",
    ] {
        assert!(!legal.contains(stale));
    }
    assert!(channels.contains("RS.legal.open(documentId)"));
    assert!(channels.contains("RS.legal.open('support')"));
    let settings = read_source(root.join("dashboard/static/js/settings.js")).expect("settings");
    assert!(settings.contains("data-about-document"));
    assert!(settings.contains("RS.legal.open(btn.getAttribute('data-about-document'))"));
    let _ = &nav;
    assert!(index.contains("/static/js/legal_documents.js"));
    assert!(channels.contains("api_blocked_contacts"));
    assert!(channels.contains("block_contact"));
    assert!(channels.contains("Report channel content"));
    assert!(channels.contains("Nothing is sent automatically"));
    assert!(channels.contains("mail@ratspeak.org"));
    assert!(state.contains("window.RS.openSupportEmail"));
    assert!(tauri.contains("fn open_support_email"));
    assert!(tauri.contains("open_support_email,"));
    assert!(tauri.contains("encode_mailto_query_component(subject)"));
    assert!(!tauri.contains("url::form_urlencoded::Serializer"));
    assert!(tauri.contains("canOpenURL: ns_url"));
    assert!(tauri.contains("options: options,"));
    assert!(tauri.contains("completionHandler: &*completion"));
    assert!(!tauri.contains("let ok: bool = msg_send![app, openURL: ns_url]"));
    assert!(android.contains("fun openSupportEmail"));
}

#[test]
fn service_readiness_refreshes_ui_without_a_startup_toast() {
    let events = read_source(repo_root().join("dashboard/static/js/tauri_events.js"))
        .expect("tauri event bridge");
    let listener = events
        .split("RS.listen('system_status'")
        .nth(1)
        .expect("system status listener")
        .split("RS.listen('identity_error'")
        .next()
        .expect("system status listener body");

    assert!(listener.contains("_initialConnectDone = true"));
    assert!(listener.contains("loadConversations"));
    assert!(listener.contains("loadIdentities"));
    assert!(!listener.contains("showToast"));
    assert!(!events.contains("Services ready"));
}

#[test]
fn android_text_sharing_is_narrow_durable_and_never_a_transport_command() {
    let root = repo_root();
    let read = |path: &str| read_source(root.join(path)).unwrap();
    let manifest = read("src-tauri/gen/android/app/src/main/AndroidManifest.xml");
    let native =
        read("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakTextShares.kt");
    let activity =
        read("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt");
    let controller = read("dashboard/static/js/text_shares.js");
    let bridge = read("src-tauri/src/text_share/android.rs");
    let model = read("src-tauri/src/text_share/model.rs");
    let shell = read("src-tauri/src/lib.rs");
    assert!(manifest.contains("android.intent.action.SEND"));
    assert!(manifest.contains("android:mimeType=\"text/plain\""));
    assert!(manifest.contains("android:mimeType=\"image/*\""));
    assert!(!manifest.contains("android.intent.action.SEND_MULTIPLE"));
    assert!(native.contains("noBackupFilesDir"));
    assert!(native.contains("AES/GCM/NoPadding"));
    assert!(native.contains("file.finishWrite(output)"));
    assert!(native.contains("ArrayBlockingQueue<Runnable>(8)"));
    assert!(!native.contains("coerceToText("));
    assert!(!native.contains("Log."));
    assert!(activity.contains("savedInstanceState?.getString(\"ratspeak.text_share_id\")"));
    assert!(activity.contains("shareIntakeId = RatspeakTextShares.receive(intent)"));
    assert!(bridge.contains("identity_switch_lock.lock_routine().await"));
    assert!(bridge.contains("current_identity_session_generation"));
    assert!(bridge.contains("owner(Some(&args.activity_generation))"));
    assert!(bridge.contains("readImageChunk"));
    assert!(bridge.contains("begin_attachment_staging"));
    assert!(bridge.contains("prune_images(&Inbox::default())"));
    let images = read(
        "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakSharedImages.kt",
    );
    assert!(images.contains("checkUriPermission"));
    assert!(images.contains("provider.applicationInfo.uid != Process.myUid()"));
    assert!(images.contains("cipher.updateAAD(aad(id, index))"));
    assert!(images.contains("MAX_BYTES = 128_000_000"));
    assert!(!images.contains("readBytes()"));
    assert!(controller.contains("attachSharedImage(holder.item.image, nativeStage)"));
    assert!(!bridge.contains("send_lxmf"));
    assert!(model.contains("send_attempted"));
    assert!(controller.contains("!isAndroid()"));
    assert!(!controller.contains("localStorage"));
    assert!(!controller.contains("navigator.clipboard"));
    assert!(shell.contains("text_share::list_text_shares"));
    let identities = read("crates/ratspeak-tauri/src/commands/identity.rs");
    let system = read("crates/ratspeak-tauri/src/commands/system.rs");
    assert!(identities.contains("forget_shared_text_drafts(&state, Some(hash_hex.clone()))"));
    assert!(system.contains("forget_shared_text_drafts(&state, None)"));
    assert!(root.join("scripts/dashboard/test_text_shares.js").is_file());
    assert!(!root.join("dashboard/scripts/test_text_shares.js").exists());
}

#[test]
fn native_codec2_distribution_notices_match_selected_rs_lxst() {
    let root = repo_root();
    let config: serde_json::Value = serde_json::from_str(
        &read_source(root.join("src-tauri/tauri.conf.json")).expect("Tauri config"),
    )
    .expect("valid Tauri config");
    let selected = root
        .parent()
        .expect("workspace")
        .join("rsLXST/crates/lxst-codec2");
    for name in [
        "NOTICE",
        "licenses/LGPL-2.1.txt",
        "licenses/KISS-FFT-BSD-3-Clause.txt",
        "licenses/upstream-Cargo.toml",
        "licenses/upstream-README.md",
    ] {
        let source = format!("../third_party/lxst-codec2/{name}");
        let target = format!("third-party/lxst-codec2/{name}");
        assert_eq!(config["bundle"]["resources"][&source], target);
        assert_eq!(
            std::fs::read(root.join("third_party/lxst-codec2").join(name)).expect("bundled notice"),
            std::fs::read(selected.join(name)).expect("selected native codec notice"),
            "notice bytes differ: {name}",
        );
    }
}

#[test]
fn factory_reset_invalidates_the_identity_cache_after_its_wipe() {
    let system = read_source(repo_root().join("crates/ratspeak-tauri/src/commands/system.rs"))
        .expect("system commands");
    let reset = rust_function_block(&system, "api_factory_reset");
    let wipe = reset
        .find("for table in db::RESET_TABLES")
        .expect("factory reset wipe");
    let bump = reset
        .find("db::note_identity_tables_changed()")
        .expect("identity generation bump");
    assert!(
        wipe < bump,
        "bumped before the wipe, a reader can cache the old identity under the new generation"
    );
}

#[test]
fn startup_never_reads_a_failed_active_identity_lookup_as_none() {
    let runtime = read_source(repo_root().join("crates/ratspeak-runtime/src/lib.rs"))
        .expect("runtime source");
    let startup = rust_function_block(&runtime, "init_rns_lxmf_inner");
    // The preferred-identity read and the recovery read both decide which
    // identity starts; a failed lookup there must stop startup.
    assert_eq!(
        startup
            .matches("read_active_identity_for_startup(&state).await")
            .count(),
        2
    );
    let read = rust_function_block(&runtime, "read_active_identity_for_startup");
    assert!(read.contains("state.set_startup_stage(\"error\")"));
}

#[test]
fn every_ipc_command_passes_the_invoke_gate() {
    let shell = read_source(repo_root().join("src-tauri/src/lib.rs")).expect("Tauri shell");
    let compact: String = shell.chars().filter(|c| !c.is_whitespace()).collect();
    assert_eq!(compact.matches("generate_handler!").count(), 1);
    assert!(
        compact.contains(
            ".invoke_handler(ratspeak_tauri::invoke_gate::gated(tauri::generate_handler!["
        )
    );
    let registered: Vec<&str> = shell
        .lines()
        .skip_while(|line| !line.contains("generate_handler!["))
        .skip(1)
        .map(str::trim)
        .take_while(|line| !line.starts_with(']'))
        .filter(|line| !line.is_empty() && !line.starts_with("//") && !line.starts_with("#["))
        .filter_map(|line| line.trim_end_matches(',').rsplit("::").next())
        .collect();
    assert!(registered.len() > 200, "command registry not found");
    let gate = read_source(repo_root().join("crates/ratspeak-tauri/src/invoke_gate.rs"))
        .expect("invoke gate");
    for list in ["IDENTITY_FREE", "LOCK_FREE"] {
        let free = gate_list(&gate, list);
        assert!(free.len() > 40, "{list} not parsed");
        for command in free {
            assert!(
                registered.contains(&command),
                "{list}: {command} is not registered"
            );
        }
    }
}

/// The command names of one of the invoke gate's lists.
fn gate_list<'a>(gate: &'a str, list: &str) -> Vec<&'a str> {
    gate.split(&format!("const {list}: &[&str] = &["))
        .nth(1)
        .and_then(|tail| tail.split("];").next())
        .unwrap_or_else(|| panic!("{list} list"))
        .lines()
        .map(str::trim)
        .filter_map(|line| line.strip_prefix('"')?.strip_suffix("\","))
        .collect()
}

/// A locked identity's data waits for its unlock; the gate still answers
/// app settings and identity management.
#[test]
fn a_locked_identity_keeps_only_settings_and_identity_management() {
    let gate = read_source(repo_root().join("crates/ratspeak-tauri/src/invoke_gate.rs"))
        .expect("invoke gate");
    let lock_free = gate_list(&gate, "LOCK_FREE");
    for scoped in [
        "api_lxmf_conversations",
        "get_conversation",
        "api_contacts",
        "api_contact_card",
        "api_blocked_contacts",
        "api_channels",
        "api_announces",
        "api_get_peers_snapshot",
        "api_list_network_interfaces",
        "activity_status",
        "get_all_game_sessions",
        "voice_status",
        "api_lxmf_limits",
        "send_lxmf_message",
        "api_set_display_name",
        "set_identity_status",
        "api_update_identity",
    ] {
        assert!(
            !lock_free.contains(&scoped),
            "{scoped} answers while locked"
        );
    }
    for unlock in [
        "unlock_identity",
        "hw_unlock",
        "switch_identity",
        "api_list_identities",
    ] {
        assert!(
            lock_free.contains(&unlock),
            "{unlock} is refused while locked"
        );
    }
}

#[test]
fn startup_never_hands_identity_less_rows_to_the_active_identity() {
    let root = repo_root();
    let db_path = root.join("crates/ratspeak-db/src/db.rs");
    let db = read_source(&db_path).expect("db source");
    let runtime =
        read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime source");
    assert!(!db.contains("fn backfill_identity_id"));
    assert!(!runtime.contains("backfill_identity_id"));

    // Nothing may claim or rewrite identity-less rows.
    let mut files = vec![db_path];
    collect_files(&root.join("crates/ratspeak-runtime/src"), &mut files);
    for path in files
        .iter()
        .filter(|path| path.extension().is_some_and(|ext| ext == "rs"))
    {
        let source = read_source(path).expect("source");
        for statement in source.split("UPDATE ").skip(1) {
            let statement: String = statement
                .split('"')
                .next()
                .unwrap_or_default()
                .chars()
                .filter(|c| !c.is_whitespace())
                .collect();
            assert!(
                !statement.contains("identity_id=''"),
                "{}: UPDATE {statement}",
                path.display()
            );
        }
    }
}

#[test]
fn active_identity_read_errors_are_not_taken_for_a_missing_identity() {
    let root = repo_root();
    let ble = read_source(root.join("crates/ratspeak-tauri/src/commands/ble.rs")).expect("ble");
    let enable = rust_function_block(&ble, "spawn_enable_ble_peer_task");
    // Saving Bluetooth Peer as off is for a missing identity, not a failed read.
    assert!(!enable.contains("get_active_identity(&p).ok().flatten()"));
    let unreadable = enable
        .find("reason = \"query_failed\"")
        .expect("read-failure branch");
    let saved_off = enable
        .find("db::set_setting(&p, BLE_PEER_ENABLED_SETTING, \"0\")")
        .expect("missing-identity branch");
    assert!(unreadable < saved_off);

    let runtime =
        read_source(root.join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime source");
    let hub = rust_function_block(&runtime, "start_channel_hub_service");
    assert!(hub.contains("reason = \"query_failed\""));
}

/// Auto-lock runs from the unlock, not from the last interaction, and its
/// copy says so.
#[test]
fn auto_lock_copy_counts_from_the_unlock() {
    let root = repo_root();
    let identity = read_source(root.join("dashboard/static/js/identity.js")).expect("identity js");
    let row = identity
        .split("_identityProp('Auto-lock',")
        .nth(1)
        .and_then(|tail| tail.split('\n').next())
        .expect("auto-lock row");
    assert!(row.contains("this long after you unlock it"), "{row}");
    assert!(
        !row.contains("inactivity") && !row.contains("idle"),
        "{row}"
    );
}

/// Auto-lock runs on the suspend-counting clock and has a watcher of its own,
/// which reads that clock again at least every 5 s: no timer counts down the
/// unlock in awake time, and the lock waits for no network or LXMF tick.
#[test]
fn auto_lock_has_a_watcher_of_its_own() {
    let runtime =
        read_source(repo_root().join("crates/ratspeak-runtime/src/lib.rs")).expect("runtime lib");
    assert!(!runtime.contains("fn arm_hw_lock_timer"));
    let tick = runtime
        .split("let mut interval = tokio::time::interval(Duration::from_millis(500));")
        .nth(1)
        .and_then(|tail| tail.split("download_coordinator.synchronize(").next())
        .expect("LXMF tick loop");
    assert!(!tick.contains("auto_lock"), "the lock waits for the tick");
    assert!(runtime.contains("const AUTO_LOCK_RECHECK: Duration = Duration::from_secs(5);"));
    let arm = rust_function_block(&runtime, "arm_auto_lock");
    assert!(arm.contains("tokio::spawn(watch_auto_lock("));
    let watcher = rust_function_block(&runtime, "watch_auto_lock");
    assert!(watcher.contains("ContinuousInstant::now()"));
    assert!(watcher.contains(".min(AUTO_LOCK_RECHECK)"));
    assert!(watcher.contains("armed_auto_lock(generation)"));
    let lock = rust_function_block(&runtime, "lock_protected_session");
    assert!(!lock.contains("sleep("));
    let refused = lock
        .find("set_hw_locked(Some(")
        .expect("the lock refuses the identity");
    let teardown = lock.find("finish_shutdown(").expect("teardown");
    assert!(
        refused < teardown,
        "the identity stays open through its teardown"
    );
}

/// A hardware change that shuts down the identity its token backs keeps that
/// identity locked, whether the change succeeds or not: lifting the lock
/// would open its data, and setup, with no PIN. An activation keeps its
/// identity locked until the load has checked the PIN. These paths need a
/// card to run, so this pins them.
#[test]
fn a_hardware_change_keeps_the_identity_it_shut_down_locked() {
    let hardware = read_source(repo_root().join("crates/ratspeak-tauri/src/commands/hardware.rs"))
        .expect("hardware commands");
    assert!(!hardware.contains("fn clear_hardware_lock_state"));
    for function in [
        "hw_provision_recoverable",
        "hw_provision_hardware_only",
        "hw_restore",
        "hw_reset_piv",
    ] {
        let block = rust_function_block(&hardware, function);
        let operation = block
            .find("run_identity_mutation(")
            .unwrap_or_else(|| panic!("{function} changes no token"));
        let kept = block
            .find("keep_hardware_identity_locked(")
            .unwrap_or_else(|| panic!("{function} lifts the lock"));
        let answered = block[operation..]
            .find(".map_err(")
            .map(|at| operation + at)
            .unwrap_or_else(|| panic!("{function} has no result"));
        assert!(kept < answered, "{function} keeps the lock only on success");
        assert!(!block.contains("set_hw_locked(None)"), "{function}");
    }
    let activation = rust_function_block(&hardware, "hw_activate_and_unlock");
    let activated = activation.find("set_active_identity(").expect("activation");
    let loaded = activation[activated..]
        .find("crate::init_rns_lxmf(")
        .map(|at| activated + at)
        .expect("load");
    let before_load = &activation[activated..loaded];
    assert!(before_load.contains("set_hw_locked(Some(hash.clone()))"));
    assert!(!before_load.contains("set_hw_locked(None)"));
}

/// The process stays dumpable on Linux. xdg-desktop-portal opens
/// `/proc/<pid>/root` to tell who calls it and refuses a caller it can't
/// read, and every file dialog, identity exports and backups included, goes
/// through a portal there.
#[test]
fn the_process_stays_dumpable_for_the_desktop_portals() {
    let process = read_source(repo_root().join("crates/ratspeak-tauri/src/process.rs"))
        .expect("process hardening");
    assert!(!process.contains("PR_SET_DUMPABLE"));
    assert!(process.contains("libc::RLIMIT_CORE"));
    assert!(process.contains("std::panic::set_hook"));
}

/// The radio rule gives ports to the user at the seat through uaccess, which
/// systemd applies in 73-seat-late.rules: it sorts before that and opens no
/// port to every local account. Packages run udevadm so plugged-in radios
/// follow it, and the copy tells the AppImage path and to drop the old file.
#[test]
fn linux_radio_rule_reaches_only_the_seat_user() {
    let root = repo_root();
    let linux = root.join("src-tauri/resources/linux");
    let mut rules: Vec<String> = std::fs::read_dir(&linux)
        .expect("Linux resources")
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name.ends_with(".rules"))
        .collect();
    rules.sort();
    assert_eq!(rules, ["70-ratspeak.rules"]);
    assert!(rules[0].as_str() < "73-seat-late.rules");
    let rule = read_source(linux.join("70-ratspeak.rules")).expect("udev rule");
    let matches: Vec<&str> = rule
        .lines()
        .filter(|line| line.starts_with("SUBSYSTEM=="))
        .collect();
    assert_eq!(matches.len(), 8);
    for line in matches {
        assert!(line.ends_with(r#", TAG+="uaccess""#), "{line}");
        assert!(
            !line.contains("MODE=") && !line.contains("GROUP="),
            "{line}"
        );
    }
    assert!(!rule.contains("0666"));
    assert!(rule.contains("/etc/udev/rules.d/99-ratspeak.rules"));

    let config: serde_json::Value = serde_json::from_str(
        &read_source(root.join("src-tauri/tauri.conf.json")).expect("Tauri config"),
    )
    .expect("valid Tauri config");
    for package in ["deb", "rpm"] {
        let bundle = &config["bundle"]["linux"][package];
        assert_eq!(
            bundle["files"]["/usr/lib/udev/rules.d/70-ratspeak.rules"],
            "resources/linux/70-ratspeak.rules",
            "{package}"
        );
        let script = bundle["postInstallScript"].as_str().expect(package);
        let script = read_source(root.join("src-tauri").join(script)).expect(package);
        assert!(script.contains("udevadm trigger --subsystem-match=tty --action=change"));
        assert!(
            script.contains("|| true"),
            "{package}: a failed trigger fails no install"
        );
    }
    assert!(
        !read_source(root.join("src-tauri/tauri.conf.json"))
            .unwrap()
            .contains("99-ratspeak")
    );

    let health = read_source(root.join("dashboard/static/js/health.js")).expect("health");
    assert!(health.contains("dialout") && health.contains("uucp"));
    let modals = read_source(root.join("dashboard/static/js/modals.js")).expect("modals");
    assert!(modals.contains("/etc/udev/rules.d/70-ratspeak.rules"));
    assert!(modals.contains("99-ratspeak.rules"));
}

/// An identity's alerts go with its session: each transition that ends one
/// withdraws them right after its generation bump, so no alert of that
/// session, checked under the routine lock, can follow.
#[test]
fn ending_an_identity_session_withdraws_its_alerts() {
    let root = repo_root();
    let read = |path: &str| read_source(root.join(path)).expect(path);
    let identity = read("crates/ratspeak-tauri/src/commands/identity.rs");
    let hardware = read("crates/ratspeak-tauri/src/commands/hardware.rs");
    let system = read("crates/ratspeak-tauri/src/commands/system.rs");
    let runtime = read("crates/ratspeak-runtime/src/lib.rs");
    for (source, function) in [
        (&identity, "switch_identity_session_held"),
        (&hardware, "hw_remove"),
        (&hardware, "hw_activate_and_unlock"),
        (&system, "api_factory_reset"),
        (&runtime, "lock_protected_session"),
    ] {
        let block = rust_function_block(source, function);
        let bump = block
            .find("bump_identity_session_generation()")
            .unwrap_or_else(|| panic!("{function} ends no session"));
        let withdraw = block
            .find("withdraw_native_notifications()")
            .unwrap_or_else(|| panic!("{function} leaves its alerts"));
        assert!(bump < withdraw, "{function} withdraws before its bump");
    }

    let notifier = read("crates/ratspeak-tauri/src/notifier.rs");
    assert!(notifier.contains("fn withdraw_all(&self)"));
    assert!(
        notifier.contains("remove_all_active()"),
        "iOS withdraws through the plugin"
    );
    assert!(notifier.contains("\"withdrawAll\""));
    let android = read(
        "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakNotifications.kt",
    );
    let withdraw = android
        .split("fun withdrawAll(")
        .nth(1)
        .and_then(|tail| tail.split("\n    }\n").next())
        .expect("Android withdrawal");
    assert!(withdraw.contains("activeNotifications"));
    assert!(withdraw.contains("alertChannels"));
    assert!(
        !android.contains("cancelAll"),
        "the service's own card stays"
    );
    let service =
        read("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakService.kt");
    let activity =
        read("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt");
    for source in [&service, &activity] {
        assert!(!source.contains("ACTION_REFRESH"));
        assert!(!source.contains("clearAllMessageNotifications"));
    }
}

/// The call alert is raised beside the voice event loop, which a transition
/// joins under the lifecycle lock: the loop never waits for that lock.
#[test]
fn the_call_alert_never_holds_up_the_voice_loop() {
    let voice =
        read_source(repo_root().join("crates/ratspeak-runtime/src/voice.rs")).expect("voice");
    let events = rust_function_block(&voice, "drive_voice_events");
    assert!(events.contains("raise_incoming_call_alert("));
    assert!(!events.contains("notify_incoming_call_if_background("));
    assert!(!events.contains("identity_switch_lock"));
    let alert = rust_function_block(&voice, "raise_incoming_call_alert");
    assert!(alert.contains("tokio::spawn("));
    assert!(alert.contains("lock_routine()"));
}

/// Copied keys and phrases leave the clipboard after a minute of clock time:
/// the deadline runs on the clock that counts suspend and its wait re-checks
/// it at least every 5 s, never one awake-time sleep. Desktop keeps them out
/// of clipboard history and clears them on quit; Android marks them
/// sensitive; iOS keeps them on the device with a native expiry. Checking
/// that needs a live clipboard, so the platform half is pinned here.
#[test]
fn copied_secrets_leave_the_clipboard() {
    let root = repo_root();
    let read = |path: &str| read_source(root.join(path)).expect(path);
    let shell = read("src-tauri/src/lib.rs");
    assert!(shell.contains("secret_clipboard::copy_secret,"));
    assert!(shell.contains("tauri::RunEvent::Exit => secret_clipboard::forget_now(),"));
    let clipboard = read("src-tauri/src/secret_clipboard.rs");
    assert!(
        clipboard.contains(
            "const CLEAR_AFTER: std::time::Duration = std::time::Duration::from_secs(60);"
        )
    );
    assert!(clipboard.contains("const RECHECK: Duration = Duration::from_secs(5);"));
    assert!(clipboard.contains("ContinuousInstant::now()"));
    assert!(clipboard.contains(".min(RECHECK)"));
    assert!(!clipboard.contains("thread::sleep"));
    assert!(!clipboard.contains("sleep(CLEAR_AFTER)"));
    for exclusion in [
        "SetExtApple::exclude_from_history",
        "SetExtWindows::exclude_from_monitoring",
        "SetExtLinux::exclude_from_history",
        "UIPasteboardOptionLocalOnly",
        "UIPasteboardOptionExpirationDate",
    ] {
        assert!(clipboard.contains(exclusion), "{exclusion}");
    }
    let android =
        read("src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakClipboard.kt");
    assert!(android.contains("ClipDescription.EXTRA_IS_SENSITIVE"));
    // Made on the main thread: before Android 9 it needs a looper, and Rust
    // calls in on threads without one.
    let bridge = read(
        "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakNativeBridge.kt",
    );
    assert!(bridge.contains("RatspeakClipboard.initialize(context.applicationContext)"));
    let gate = read("crates/ratspeak-tauri/src/invoke_gate.rs");
    for list in ["IDENTITY_FREE", "LOCK_FREE"] {
        assert!(gate_list(&gate, list).contains(&"copy_secret"), "{list}");
    }
    // Every recovery phrase and access file goes through it.
    for path in [
        "dashboard/static/js/identity.js",
        "dashboard/static/js/setup.js",
        "dashboard/static/js/network_ownership.js",
    ] {
        let source = read(path);
        assert!(source.contains("RS.copySecret("), "{path}");
        for secret in [
            "RS.copyText(mnemonic",
            "RS.copyText(phrase",
            "RS.copyText(setupRecoveryMnemonic",
            "RS.copyText(content",
        ] {
            assert!(!source.contains(secret), "{path}: {secret}");
        }
    }
}

/// The app hardens its process before anything else runs or any secret is
/// in memory; the hardening itself is tested in a process of its own.
#[test]
fn the_app_hardens_its_process_first() {
    let shell = read_source(repo_root().join("src-tauri/src/lib.rs")).expect("Tauri shell");
    let run = rust_function_block(&shell, "run");
    let body = run[run.find('{').unwrap() + 1..].trim_start();
    assert!(
        body.starts_with("ratspeak_tauri::process::harden();"),
        "{body}"
    );
}

/// Discovery goes through the network settings commands: its keys are written
/// before each start, a change is one restart, and the list has one limit.
#[test]
fn discovery_settings_use_the_network_settings_commands() {
    let root = repo_root();
    let read = |path: &str| read_source(root.join(path)).unwrap_or_else(|_| panic!("{path}"));
    let index = read("dashboard/index.html");
    let ns = read("dashboard/static/js/network_settings.js");
    let shell = read("src-tauri/src/lib.rs");
    let commands = read("crates/ratspeak-tauri/src/commands/network_settings.rs");
    let gate = read("crates/ratspeak-tauri/src/invoke_gate.rs");

    assert!(index.contains(r#"<script src="/static/js/network_settings.js"#));
    for command in [
        "api_network_settings",
        "set_network_settings",
        "api_restart_impact",
        "api_discovered_interfaces",
        "connect_discovered_interface",
        "keep_joined_interface",
    ] {
        assert!(ns.contains(&format!("'{command}'")), "{command}");
        assert!(
            shell.contains(&format!(
                "ratspeak_tauri::commands::network_settings::{command},"
            )),
            "{command} is not registered"
        );
        assert!(
            commands.contains(&format!("pub async fn {command}(")),
            "{command}"
        );
        // The active identity's network: no answer while none is active or it is locked.
        for list in ["IDENTITY_FREE", "LOCK_FREE"] {
            assert!(
                !gate_list(&gate, list).contains(&command),
                "{list}: {command}"
            );
        }
    }
    assert!(ns.contains("title: 'Restart the network?'"));
    assert!(ns.contains("toast(opts.done || 'Network restarted'"));
    assert!(ns.contains("setBadge(opts.value, 'Restarting…')"));
    assert!(index.contains(r#"<div class="netmap-root" id="network-root"></div>"#));
    assert!(ns.contains("RS.networkView.render()"));
    // Restart consequences and the current choice.
    assert!(ns.contains("connected devices will disconnect for a moment."));
    assert!(ns.contains("checked: c.value === currentValue"));
    // Unknown implementations show only while joining; each switch saves one field.
    assert!(ns.contains("show('ns-unknown-impl-row', s.discover && s.autojoin > 0);"));
    // Discover servers switches only in Network; Settings says where.
    assert!(ns.contains("setBadge('ns-discover-value', s.discover ? 'On' : 'Off');"));
    assert!(!ns.contains("ns-discover-toggle"));
    for (toggle, state) in [
        (
            "ns-unknown-impl-toggle",
            "s.autoconnect_unknown_implementations",
        ),
        ("ns-require-stamps-toggle", "s.require_stamps"),
        ("ns-mtu-toggle", "!s.link_mtu_discovery_off"),
    ] {
        assert!(
            ns.contains(&format!("setToggle('{toggle}', {state});")),
            "{toggle}"
        );
        assert!(ns.contains(&format!("bindToggle('{toggle}', ")), "{toggle}");
    }
    assert!(ns.contains("return { link_mtu_discovery_off: !on };"));
    assert!(ns.contains(
        "var GROUPS = ['discovery-settings-body', 'stamp-settings-body', 'link-settings-body'];"
    ));
    assert_eq!(ns.matches("placeholder: 'Paste an address'").count(), 1);
    let network_view =
        read_source(root.join("dashboard/static/js/network_view.js")).expect("network view");
    assert!(network_view.contains("RS.discovery.keep(c.id)"));

    // A change reaches its consumer: saved, written into the config, then one restart.
    let set = rust_function_block(&commands, "set_network_settings");
    assert!(set.contains("network_ownership::require_local_interfaces(&state)"));
    let saved = set.find("store(&state, &next)").expect("save");
    let written = set
        .find("write_config(&state, &next)")
        .expect("config write");
    let restarted = set.find("restart(&state).await").expect("restart");
    assert!(saved < written && written < restarted);
    assert_eq!(set.matches("restart(&state).await").count(), 1);
    // A failure leaves the previous settings in the store and the config.
    assert_eq!(set.matches("store(&state, &previous).await").count(), 2);
    assert!(set.contains("write_config(&state, &previous)"));
    assert!(
        rust_function_block(&commands, "restart").contains("ratspeak_runtime::restart_rns_lxmf(")
    );
    let runtime = read("crates/ratspeak-runtime/src/lib.rs");
    let start = rust_function_block(&runtime, "init_rns_lxmf_inner");
    assert!(
        start
            .contains("rns_config::apply_network_settings(&config_dir, &state.network_settings())")
    );
    // A profile with none stored takes them from the config first, keeping its hand-written keys.
    assert!(start.contains(
        "state.seed_network_settings(&config_dir)\n            && rns_config::apply_network_settings("
    ));
    let rns_config = read("crates/ratspeak-runtime/src/rns_config.rs");
    let keys = rust_function_block(&rns_config, "network_settings_keys");
    for key in [
        "discover_interfaces",
        "autoconnect_discovered_interfaces",
        "autoconnect_unverified_implementations",
        "interface_discovery_sources",
        "link_mtu_discovery",
        "stamps",
        "enforce_stamps",
    ] {
        assert!(keys.contains(&format!("\"{key}\"")), "{key}");
    }
    // Announces and path requests are always stamped: no switch, no key, no stored field.
    for key in ["stamp_destinations", "stamp_prs"] {
        assert!(!keys.contains(&format!("\"{key}\"")), "{key}");
    }
    assert!(!ns.contains("stamp_outgoing") && !index.contains("ns-stamp-toggle"));
    assert!(keys.contains("yes(autojoin && s.autoconnect_unknown_implementations)"));
    // Link requests are stamped whenever a destination announces a cost; always is for testing.
    assert!(!keys.contains("always_stamp_lrs"));
    // Ratspeak starts Reticulum without stamp overrides, so the config decides.
    let rns = read("crates/ratspeak-runtime/src/rns.rs");
    assert!(!rns.contains("enable_stamping") && !rns.contains("options.enforce_stamps"));
    for other in ["blackhole_sources", "respond_to_probes", "discoverable"] {
        assert!(!keys.contains(other), "{other} is not a discovery key");
    }
    // Upstream defaults: a fresh install has discovery and joining off.
    let state = read("crates/ratspeak-runtime/src/state.rs");
    assert!(state.contains(
        "crate::db::get_setting(&db, NETWORK_SETTINGS_KEY)\n                .and_then(|v| serde_json::from_str(&v).ok())\n                .unwrap_or_default();"
    ));
    assert!(state.contains("const RETIRED_NETWORK_SETTINGS: [&str; 1] = [\"stamp_outgoing\"];"));
    let types = read("crates/ratspeak-core/src/types.rs");
    assert!(types.contains(
        "#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]\npub struct NetworkSettings {"
    ));

    // One named limit, applied where the list is made for the UI, after one row per server.
    assert!(commands.contains("pub const DISCOVERED_LIST_LIMIT: usize = 100;"));
    assert!(
        rust_function_block(&commands, "api_discovered_interfaces")
            .contains("entries: listed(&records, &live, &saved, DISCOVERED_LIST_LIMIT),")
    );
    // Joined is read from how the trusted crate names the Backbone client it auto-connects.
    assert!(commands.contains("== rns_interface::backbone::BackboneClientConfig::new("));
    let backbone = read("../rsReticulum/crates/rns-interface/src/backbone.rs");
    assert!(backbone.contains(
        r#"InterfaceIdentity::new(&python_name, &config.name, "BackboneClientInterface")"#
    ));
    let reticulum = read("../rsReticulum/crates/rns-runtime/src/reticulum.rs");
    let spawned = rust_function_block(&reticulum, "spawn_discovered_backbone_client");
    assert!(
        spawned.contains("rns_interface::backbone::BackboneClientConfig::new(name, host, port)")
    );

    let listed = rust_function_block(&commands, "listed");
    let deduplicated = listed
        .find("entries.retain(|e| seen.insert(")
        .expect("one row per server");
    let limited = listed.find("limit.saturating_sub(held)").expect("limit");
    assert!(deduplicated < limited);
    assert!(listed.contains("e.joined || e.added"));
}

/// The dashboard's table of outbound states is the runtime's, name for name
/// and in the same order.
#[test]
fn the_dashboard_state_table_matches_the_runtime() {
    use ratspeak_core::delivery::{OutboundState, PROGRESS_STEPS, Phase};

    let lxmf = read_source(repo_root().join("dashboard/static/js/lxmf.js")).expect("messaging js");
    let table = lxmf
        .split("var LXMF_OUTBOUND_STATES = {\n")
        .nth(1)
        .and_then(|tail| tail.split("\n};").next())
        .expect("the dashboard state table");
    let dashboard = table
        .lines()
        .map(|line| {
            let (name, phase) = line.trim().split_once(": ").expect("name: 'phase'");
            (name, phase.trim_end_matches(',').trim_matches('\''))
        })
        .collect::<Vec<_>>();
    let runtime = OutboundState::ALL
        .into_iter()
        .map(|state| {
            let phase = match state.phase() {
                Phase::InFlight => "flight",
                Phase::Waiting => "waiting",
                Phase::Ended => "ended",
                Phase::Done => "done",
            };
            (state.as_str(), phase)
        })
        .chain(PROGRESS_STEPS.into_iter().map(|step| (step, "progress")))
        .collect::<Vec<_>>();
    assert_eq!(dashboard, runtime);

    // A bubble keeps the check from the step the outbox records as a copy sent.
    let copy = OutboundState::ALL
        .into_iter()
        .filter(|state| state.sends_a_copy())
        .map(OutboundState::as_str)
        .collect::<Vec<_>>();
    assert_eq!(copy, ["sent"]);
    assert!(lxmf.contains("if (msg.state === 'sent' || step === 'sent') msg.copy_sent = true;"));
}

/// Keys leave only through the exports that ask for the identity's PIN or a
/// confirmation; the raw-key commands that asked for neither are gone.
#[test]
fn identity_keys_leave_only_through_authorized_exports() {
    let root = repo_root();
    let identity = read_source(root.join("crates/ratspeak-tauri/src/commands/identity.rs"))
        .expect("identity commands");
    let shell = read_source(root.join("src-tauri/src/lib.rs")).expect("Tauri shell");
    for removed in ["fn api_export_identity(", "fn api_export_identity_base64("] {
        assert!(!identity.contains(removed), "{removed}");
    }
    assert!(!shell.contains("identity::api_export_identity,"));
    assert!(!shell.contains("identity::api_export_identity_base64,"));
    for export in [
        "api_export_identity_reticulum_base64",
        "api_export_identity_reticulum_base32",
        "api_export_identity_backup_base64",
    ] {
        assert!(
            rust_function_block(&identity, export).contains("export_identity("),
            "{export}"
        );
    }
    let reveal = rust_function_block(&identity, "reveal_identity_mnemonic");
    assert!(reveal.contains("active_identity_id(&state)"));
    assert!(reveal.contains("release_passcode("));
    let runtime = read_source(root.join("crates/ratspeak-runtime/src/lxmf.rs")).expect("lxmf");
    assert!(!runtime.contains("pub fn export_identity("));
}

// ---------------------------------------------------------------------------
// Waiting messages: the dashboard side.
// ---------------------------------------------------------------------------

/// A waiting message has one mark, Try now and Stop trying ahead of the usual
/// menu rows, a notice only when 24 hours ran out, and no mark in the list.
#[test]
fn a_waiting_message_is_marked_and_stoppable_and_the_list_shows_no_mark() {
    let root = repo_root();
    let lxmf = read_source(root.join("dashboard/static/js/lxmf.js")).expect("messaging js");
    let css =
        read_source(root.join("dashboard/static/css/09-messaging.css")).expect("messaging css");
    let list = read_source(root.join("crates/ratspeak-runtime/src/messaging.rs"))
        .expect("conversation list");

    assert!(lxmf.contains(
        "var MSG_WAITING_TITLE = 'Waiting to send. Ratspeak keeps trying for up to 24 hours.';"
    ));
    assert!(lxmf.contains(
        "waiting: ['Waiting to send', '<path d=\"M4 2h8M4 14h8M5 2v2.5L8 8l-3 3.5V14M11 2v2.5L8 8l3 3.5V14\"/>'],"
    ));
    assert!(
        lxmf.contains("if (kind === 'failed' || kind === 'waiting') {"),
        "the hourglass is a button that opens the message menu"
    );
    assert!(
        !css.contains("msg-mark--waiting"),
        "the hourglass takes the meta colour and has no animation"
    );

    let position = |needle: &str| lxmf.find(needle).unwrap_or_else(|| panic!("{needle}"));
    let try_now = position("' msg-ctx-try-now', 'try-now', 'refresh', 'Try now'");
    let stop_trying = position("' msg-ctx-stop-trying', 'stop-trying', 'x', 'Stop trying'");
    let retry = position("' msg-ctx-retry', 'retry', 'refresh', 'Retry…'");
    let show_in_activity =
        position("' msg-ctx-activity', 'show-activity', 'activity', 'Show in Activity'");
    assert!(try_now < stop_trying && stop_trying < retry && retry < show_in_activity);
    assert!(lxmf.contains(
        "return RS.invoke('try_waiting_now', {\n        args: { msg_id: msg.id }\n    })"
    ));
    let stop = lxmf
        .split("function _stopWaitingLxmfMessage(msg) {")
        .nth(1)
        .and_then(|tail| tail.split("\n}\n").next())
        .expect("Stop trying");
    assert!(stop.contains("return _invokeLxmfCancel(msg.id).then(function(resp)"));
    assert!(!stop.contains("rsConfirm"), "Stop trying asks nothing");

    assert!(lxmf.contains("if (data.step === 'waiting' || data.step === 'sending') {"));
    assert!(lxmf.contains(
        "if (current === 'waiting') return resolvedState === 'sending' ? 'sending' : null;"
    ));
    assert!(lxmf.contains("_noticeUndeliveredMessage(data.destination, data.reason);"));
    assert!(lxmf.contains("if (reason === 'keep_trying_off') return;"));
    assert!(lxmf.contains(
        "showToast('Message to ' + name + ' not delivered after 24 hours', 'toast-action', 4000,"
    ));

    assert!(list.contains("\"last_state\": (direction == \"outbound\").then_some(last_state),"));
    assert!(list.contains("\"last_msg_id\": last_msg_id,"));
    // Delivery marks live on the bubbles; the conversation list reads neither field.
    assert!(!lxmf.contains("last_state") && !lxmf.contains("last_msg_id"));
    assert!(!css.contains(".conv-preview .msg-state"));
}

/// Waiting messages are woken by one engine, called at one place in the tick,
/// and told about from the places that can know a recipient is nearer.
#[test]
fn waiting_messages_are_woken_by_one_engine_under_the_manager_lock() {
    let root = repo_root();
    let source = |path: &str| read_source(root.join(path)).unwrap_or_else(|_| panic!("{path}"));
    let production = |source: String| {
        source
            .split("\n#[cfg(test)]\nmod ")
            .next()
            .expect("production code")
            .to_owned()
    };
    let runtime = source("crates/ratspeak-runtime/src/lib.rs");
    let announces = production(source("crates/ratspeak-runtime/src/announce_handlers.rs"));
    let messaging = production(source("crates/ratspeak-tauri/src/commands/messaging.rs"));
    let system = source("crates/ratspeak-tauri/src/commands/system.rs");
    let shell = source("src-tauri/src/lib.rs");

    // The tick: after resumed attachments are admitted, before its own work,
    // on full ticks only; what it did is told once the lock is released.
    let tick = runtime
        .split("let hold_started = std::time::Instant::now();")
        .nth(1)
        .and_then(|tail| tail.split("let tick_held = hold_started.elapsed();").next())
        .expect("the tick's locked section");
    let squeezed = tick.split_whitespace().collect::<String>();
    assert!(squeezed.contains(
        "if!delivery_only{admit_resumes_within_budget(&tick_state_for_lxmf,mgr);wakes=run_wakes(&tick_state_for_lxmf,mgr);}"
    ));
    assert!(squeezed.contains("letmutresults=std::mem::take(&mutwakes.failed);results.extend("));
    let told = runtime
        .find("apply_wake_outcome(&tick_state, tick_activity_origin, &wakes);")
        .expect("the outcome is told");
    assert!(told < runtime.find("let mut persisted:").unwrap());
    assert_eq!(
        runtime
            .matches("run_wakes(&tick_state_for_lxmf, mgr)")
            .count(),
        1
    );

    // An interface coming up, a new path, and a heard announce, each where it is seen.
    let edge = runtime
        .split("if state_changed {")
        .nth(1)
        .expect("the interface edge");
    assert!(
        edge.trim_start()
            .starts_with("if online {\n                                state.wake_waiting(lxmf::WakeEvent::InterfaceOnline);")
    );
    assert!(runtime.contains(
        "state.wake_waiting(lxmf::WakeEvent::Heard(destination));\n            PollActivityObservation::PathObserved { destination, hops }"
    ));
    assert!(runtime.contains("state.wake_waiting(lxmf::WakeEvent::Heard(*recipient));"));
    assert_eq!(
        announces
            .matches("state.wake_waiting(crate::lxmf::WakeEvent::Heard(event.destination_hash));")
            .count(),
        2,
        "a recipient's announce and an Offline Inbox node's"
    );
    let resumed = system
        .split("if fg && !was {")
        .nth(1)
        .and_then(|tail| tail.split("} else if !fg && was {").next())
        .expect("the foreground edge");
    assert!(resumed.contains("state.wake_waiting(ratspeak_runtime::lxmf::WakeEvent::Resumed);"));

    // Every send tells its first step through one place, which knows a held send.
    assert_eq!(messaging.matches("emit_lxmf_send_taken(").count(), 6);
    assert_eq!(messaging.matches("\"step\": \"sending\"").count(), 1);
    assert_eq!(messaging.matches("\"step\": \"waiting\"").count(), 1);
    assert!(messaging.contains("state.wake_waiting(crate::lxmf::WakeEvent::NewSend(recipient));"));
    assert!(messaging.contains("state.wake_waiting(crate::lxmf::WakeEvent::TryNow(recipient));"));
    assert!(shell.contains("ratspeak_tauri::commands::messaging::try_waiting_now,"));

    // Stop trying: the manager and the row are stopped in one place, under one lock.
    let stop = runtime
        .split("pub fn stop_outbound_message(")
        .nth(1)
        .and_then(|tail| tail.split("\n}\n").next())
        .expect("the stop");
    let locked = stop.find("let mut lxmf = state.lxmf.lock().ok();").unwrap();
    let row = stop.find("db::cancel_outbound_message_state(").unwrap();
    let unlocked = stop.find("drop(lxmf);").unwrap();
    assert!(locked < row && row < unlocked);
    assert!(messaging.contains("ratspeak_runtime::stop_outbound_message("));
    assert!(!messaging.contains("db::cancel_outbound_message_state("));
    assert!(messaging.contains("\"only_waiting\": stopped.only_waiting,"));
}

/// A send that starts at the Offline Inbox needs a node in use; whether the
/// node can take it is found out in one place, in the time a live send gets.
#[test]
fn offline_inbox_sends_wait_as_live_sends_do() {
    let root = repo_root();
    let source = |path: &str| read_source(root.join(path)).unwrap_or_else(|_| panic!("{path}"));
    let production = |source: String| {
        source
            .split("\n#[cfg(test)]\nmod ")
            .next()
            .expect("production code")
            .to_owned()
    };
    let runtime = source("crates/ratspeak-runtime/src/lib.rs");
    let manager = production(source("crates/ratspeak-runtime/src/lxmf.rs"));
    let engine = production(source("crates/ratspeak-runtime/src/lxmf/waiting.rs"));
    let live = production(source("crates/ratspeak-runtime/src/lxmf/preparation.rs"));
    let messaging = production(source("crates/ratspeak-tauri/src/commands/messaging.rs"));
    let games = source("crates/ratspeak-tauri/src/commands/games.rs");

    // One length of wait for a route, live or by the inbox.
    assert!(live.contains("let limit = self.discovery_limit(dest);"));
    assert_eq!(live.matches("PATH_REQUEST_MI").count(), 1);
    let window = manager
        .split("fn prepare_propagated_outbound(")
        .nth(1)
        .and_then(|tail| tail.split("\n    fn ").next())
        .expect("the inbox preparation");
    assert!(window.contains("self.discovery_limit(lacking)"));
    assert!(window.contains("self.router.mark_outbound_failed(&id);"));
    assert!(!manager.contains("INBOX_READY_WAIT"));

    // The engine, a new send, and a resumed send ask only whether a node is in use.
    assert!(!engine.contains("fn inbox_ready"));
    assert!(engine.contains("let inbox_in_use = self.router.outbound_propagation_node.is_some();"));
    assert_eq!(manager.matches("self.held_at_send(").count(), 3);
    assert_eq!(manager.matches("RESUME_RELAY_WAIT_SECS").count(), 2);
    let resumed = manager
        .split("fn queue_resumed(")
        .nth(1)
        .expect("the resume")
        .split_whitespace()
        .collect::<String>();
    assert!(resumed.contains(
        "self.client_propagation_enabled&&!self.keep_trying&&now-send.since<RESUME_RELAY_WAIT_SECS"
    ));

    // Only a stored message is taken while the inbox is out of reach.
    assert!(messaging.contains("send == InboxSend::Stored && state.lxmf_keep_trying_enabled(),"));
    assert_eq!(messaging.matches("InboxSend::Stored,").count(), 5);
    let reaction = messaging
        .split("pub async fn send_reaction(")
        .nth(1)
        .and_then(|tail| tail.split("\n#[tauri::command]").next())
        .expect("the reaction send");
    assert!(reaction.contains("InboxSend::Unstored,"));
    assert_eq!(
        games
            .matches("crate::commands::messaging::InboxSend::Unstored,")
            .count(),
        2
    );

    // A message that came live, and a proof of delivery, show the peer is in reach.
    assert!(runtime.contains(
        "if source.marks_sender_seen() {\n        state.wake_waiting(lxmf::WakeEvent::Heard(msg.source_hash()));"
    ));
    let squeezed = runtime.split_whitespace().collect::<String>();
    assert!(squeezed.contains(
        "letrecipient=ifmatches!(written,Some((\"delivered\",..))){recipient_of_proof(&state_for_db,&p,&identity_for_db,&msg_id_for_db,)}else{None};"
    ));
    assert!(squeezed.contains(
        "letrecipient=updated.then(||recipient_of_proof(&state_for_db,&p,&identity_for_db,&msg_id_for_db)).flatten();"
    ));
}

/// Activity words the wait, the new attempt, every reason the runtime can
/// record, and every cause of a new attempt.
#[test]
fn activity_words_every_delivery_reason_and_retry_cause() {
    let root = repo_root();
    let activity = read_source(root.join("dashboard/static/js/activity.js")).expect("activity js");
    let catalog = read_source(root.join("crates/ratspeak-runtime/src/activity/catalog.rs"))
        .expect("activity catalog");
    let schema = read_source(root.join("crates/ratspeak-runtime/src/activity/schema.rs"))
        .expect("activity schema");

    for (kind, line) in [
        ("lxmf.delivery.deferred", "Message waiting to send"),
        ("lxmf.delivery.retrying", "Message trying again"),
    ] {
        assert!(schema.contains(&format!("\"{kind}\"")), "{kind}");
        assert!(activity.contains(&format!("'{kind}': '{line}',")), "{kind}");
        assert!(
            activity
                .split("var ACTIVITY_REASON_IN_META_KINDS = [")
                .nth(1)
                .and_then(|tail| tail.split("];").next())
                .is_some_and(|kinds| kinds.contains(&format!("'{kind}'"))),
            "{kind} shows its reason beside the area"
        );
    }

    let labels = activity
        .split("var ACTIVITY_DELIVERY_REASON_LABELS = {")
        .nth(1)
        .and_then(|tail| tail.split("\n};").next())
        .expect("delivery reason labels");
    let reasons = catalog
        .split("impl DeliveryFailureReason {")
        .nth(1)
        .and_then(|tail| {
            tail.split("pub const fn code(self) -> &'static str {")
                .nth(1)
        })
        .and_then(|tail| tail.split("\n    }\n").next())
        .expect("delivery failure codes")
        .lines()
        .filter_map(|line| line.split_once("=> \""))
        .map(|(_, code)| code.trim_end_matches("\","))
        .collect::<Vec<_>>();
    assert!(reasons.contains(&"wait_expired") && reasons.len() >= 20);
    assert!(reasons.contains(&"behind_earlier"));
    let causes = ratspeak_core::delivery::WakeCause::ALL.map(|cause| cause.code());
    assert_eq!(causes.len(), 8);
    for code in reasons.into_iter().chain(causes) {
        assert!(
            labels.contains(&format!("\n    {code}: ")),
            "{code} has no wording"
        );
    }
    assert!(labels.contains("wait_expired: 'Not delivered after 24 hours'"));
    assert!(labels.contains("attempts_exhausted: 'Tried several times'"));
    assert!(!activity.contains("Out of retries") && !activity.contains("Too old to send"));
}

#[test]
fn failed_storage_writes_surface_a_copyable_error_once_per_operation() {
    let root = repo_root();
    let db = read_source(root.join("crates/ratspeak-db/src/db.rs")).expect("db");
    let write_error =
        read_source(root.join("crates/ratspeak-db/src/write_error.rs")).expect("write errors");
    let reporter = read_source(root.join("crates/ratspeak-runtime/src/storage_errors.rs"))
        .expect("storage errors");
    let state = read_source(root.join("crates/ratspeak-runtime/src/state.rs")).expect("state");
    let events =
        read_source(root.join("dashboard/static/js/tauri_events.js")).expect("frontend events");
    let toasts = read_source(root.join("dashboard/static/js/toasts.js")).expect("toasts");

    let touch = rust_function_block(&db, "touch_identity_activity_updates");
    assert!(!touch.contains("Err(_)") && !touch.contains(".is_ok()"));
    assert!(touch.contains(".or_report(\"touch_identity_activity_updates\")"));
    assert!(write_error.contains("tracing::error!(operation, %error, \"database write failed\");"));
    assert!(write_error.contains("static HOOK: OnceLock<WriteErrorHook>"));

    assert!(state.contains("crate::storage_errors::install(Arc::clone(&emitter));"));
    assert!(reporter.contains("ratspeak_db::set_storage_write_error_hook("));
    assert!(reporter.contains("const STORAGE_ERROR_EVENT: &str = \"storage_error\";"));
    assert!(reporter.contains("\"Ratspeak couldn't save some changes.\""));
    assert!(reporter.contains(".insert(error.operation)"));
    assert!(reporter.contains("\"details\": details"));

    assert!(events.contains("RS.listen('storage_error'"));
    assert!(events.contains("RS.copyText(details)"));
    assert!(events.contains("'Copy details');"));
    assert!(
        toasts.contains("function showToast(message, colorClass, duration, onClick, actionLabel)")
    );
    assert!(toasts.contains("link.textContent = actionLabel;"));
}

#[test]
fn database_write_transactions_take_the_write_lock_up_front() {
    // A deferred transaction that reads and then writes fails at once with
    // "database is locked" when another connection commits in between;
    // BEGIN IMMEDIATE waits for the busy timeout instead.
    let db = read_source(repo_root().join("crates/ratspeak-db/src/db.rs")).expect("db.rs");
    let deferred: Vec<&str> = db
        .match_indices(".transaction()")
        .map(|(at, _)| {
            let start = db[..at]
                .rfind("\nfn ")
                .max(db[..at].rfind("\npub fn "))
                .unwrap_or(0);
            let name = db[start..]
                .trim_start()
                .trim_start_matches("pub ")
                .trim_start_matches("fn ");
            &name[..name.find('(').unwrap_or(name.len())]
        })
        .collect();
    assert_eq!(
        deferred,
        vec!["get_settings"],
        "only read-only transactions may be deferred"
    );
}

#[test]
fn release_mobile_webviews_are_inspectable_only_through_the_devtools_policy() {
    // Release APKs keep Android's default (off on user builds); only wry's policy call may change it.
    let root = repo_root();
    let gradle = read_source(root.join("src-tauri/gen/android/app/build.gradle.kts"))
        .expect("Android app Gradle source");
    let release = gradle
        .split("getByName(\"release\")")
        .nth(1)
        .and_then(|tail| tail.split("\n        }\n").next())
        .expect("release build type");
    assert!(!release.contains("isDebuggable"));
    assert!(!release.contains("isJniDebuggable"));
    let manifest = read_source(root.join("src-tauri/gen/android/app/src/main/AndroidManifest.xml"))
        .expect("Android manifest");
    assert!(!manifest.contains("android:debuggable"));

    let mut native = Vec::new();
    collect_files(
        &root.join("src-tauri/gen/android/app/src/main"),
        &mut native,
    );
    for path in native.iter().filter(|path| {
        path.extension()
            .is_some_and(|ext| ext == "kt" || ext == "java")
    }) {
        let source = read_source(path).expect("Android source");
        assert!(
            !source.contains("setWebContentsDebuggingEnabled"),
            "{} must leave WebView inspection to the devtools policy",
            path.display()
        );
    }

    let wry = read_source(root.join("vendor/wry-0.57.1/src/android/main_pipe.rs"))
        .expect("vendored wry Android pipe");
    assert!(wry.contains("\"setWebContentsDebuggingEnabled\",\n            \"(Z)V\",\n            &[devtools.into()],"));
    let lib = read_source(root.join("src-tauri/src/lib.rs")).expect("Tauri shell");
    assert!(lib.contains("let window = window.devtools(mobile_webview_devtools_enabled(\n        cfg!(debug_assertions),\n        diagnostics_enabled(),\n    ));"));
}

/// The Discovered list is ranked, and one server shows its freshest copy.
#[test]
fn discovered_entries_are_ranked() {
    let commands =
        read_source(repo_root().join("crates/ratspeak-tauri/src/commands/network_settings.rs"))
            .expect("network settings commands");
    let listed = rust_function_block(&commands, "listed");
    let fresh = listed
        .find("entries.sort_by(freshness);")
        .expect("dedupe order");
    let dedupe = listed
        .find("entries.retain(|e| seen.insert(")
        .expect("dedupe");
    let ranked = listed.find("entries.sort_by(ranking);").expect("ranking");
    assert!(fresh < dedupe && dedupe < ranked);
    assert!(
        rust_function_block(&commands, "api_discovered_interfaces")
            .contains("trusted: state.network_settings().trusted_publishers,")
    );
}

/// UI memory is an app setting: answered before an identity is active or
/// while it is locked, and stored for an allowlist of keys only.
#[test]
fn ui_state_is_an_app_setting() {
    let root = repo_root();
    let read = |path: &str| read_source(root.join(path)).unwrap_or_else(|_| panic!("{path}"));
    let interfaces = read("crates/ratspeak-tauri/src/commands/interfaces.rs");
    let gate = read("crates/ratspeak-tauri/src/invoke_gate.rs");
    assert!(interfaces.contains("pub async fn set_ui_state("));
    assert!(
        read("src-tauri/src/lib.rs")
            .contains("ratspeak_tauri::commands::interfaces::set_ui_state,")
    );
    for list in ["IDENTITY_FREE", "LOCK_FREE"] {
        assert!(gate_list(&gate, list).contains(&"set_ui_state"), "{list}");
    }
    let settings = rust_function_block(&interfaces, "api_app_settings");
    for key in [
        "activity_tab_seen",
        "network_map_collapsed",
        "network_ways_collapsed",
        "network_connected_once",
        "update_last_checked",
    ] {
        assert!(
            settings.contains(&format!("\"{key}\": ui_state.{key},")),
            "{key}"
        );
    }
}

/// Pause all and Resume all are interface commands of the active identity's
/// network; Resume all goes through `resume_interface`, and the hub payload
/// carries what they hold.
#[test]
fn pause_all_and_resume_all_are_interface_commands() {
    let root = repo_root();
    let read = |path: &str| read_source(root.join(path)).unwrap_or_else(|_| panic!("{path}"));
    let interfaces = read("crates/ratspeak-tauri/src/commands/interfaces.rs");
    let ble = read("crates/ratspeak-tauri/src/commands/ble.rs");
    let shared = read("crates/ratspeak-tauri/src/commands/shared.rs");
    let shell = read("src-tauri/src/lib.rs");
    let gate = read("crates/ratspeak-tauri/src/invoke_gate.rs");

    for (module, command, source) in [
        ("interfaces", "pause_all_interfaces", &interfaces),
        ("interfaces", "resume_all_interfaces", &interfaces),
        ("interfaces", "api_interface_lifecycle", &interfaces),
        ("ble", "set_ble_peer_duration", &ble),
    ] {
        assert!(
            source.contains(&format!("pub async fn {command}(")),
            "{command}"
        );
        assert!(
            shell.contains(&format!("ratspeak_tauri::commands::{module}::{command},")),
            "{command} is not registered"
        );
        for list in ["IDENTITY_FREE", "LOCK_FREE"] {
            assert!(
                !gate_list(&gate, list).contains(&command),
                "{list}: {command}"
            );
        }
    }
    for (source, command) in [
        (&interfaces, "pause_all_interfaces"),
        (&interfaces, "resume_all_interfaces"),
        (&ble, "set_ble_peer_duration"),
    ] {
        assert!(
            rust_function_block(source, command)
                .contains("network_ownership::require_local_interfaces(&state)"),
            "{command} must enforce ownership in the backend"
        );
    }

    // Pause all pauses each interface as a pause does, under the same lock.
    let pause = rust_function_block(&interfaces, "pause_interface");
    let pause_all = rust_function_block(&interfaces, "pause_all_interfaces");
    for block in [pause, pause_all] {
        assert!(block.contains("state.auto_interface_lock.clone().lock_owned().await"));
        assert!(block.contains("begin_interface_pause("));
        assert!(block.contains("finish_interface_pause("));
    }
    assert!(pause_all.contains("lifecycle.record_pause_all("));
    assert!(pause_all.contains("crate::commands::ble::pause_ble_peer(&st, activity_fence)"));
    // Resume all restores through resume_interface: its limits and preflights hold.
    let resume_all = rust_function_block(&interfaces, "resume_all_interfaces");
    assert!(resume_all.contains("lifecycle.take_resume_all("));
    assert!(resume_all.contains("resume_interface(state.clone(), args).await"));
    assert!(resume_all.contains("crate::commands::ble::resume_ble_peer("));
    // Started alone, an interface leaves the set; removed, it is forgotten.
    let resume = rust_function_block(&interfaces, "resume_interface");
    assert!(resume.contains("lifecycle.retain_paused(identity, &ifaces);"));
    for command in [
        "remove_lora_interface",
        "disable_auto_interface",
        "remove_tcp_connection",
        "remove_tcp_server",
        "remove_backbone_connection",
        "remove_backbone_server",
    ] {
        assert!(
            rust_function_block(&interfaces, command).contains("forget_interface_lifecycle("),
            "{command}"
        );
    }
    // The payload reads the in-memory mirror.
    let payload = rust_function_block(&shared, "hub_interfaces_payload");
    assert!(payload.contains("obj.insert(\"lifecycle\".to_string(), lifecycle);"));
    let lifecycle = rust_function_block(&shared, "interface_lifecycle_payload");
    assert!(lifecycle.contains("state\n        .interface_lifecycle\n        .read("));
    assert!(!lifecycle.contains("db::"));
}

/// A paused Bluetooth Peer keeps its request and timer; startup leaves it
/// paused, and its timer follows the wall clock.
#[test]
fn a_paused_bluetooth_peer_keeps_its_timer() {
    let root = repo_root();
    let read = |path: &str| read_source(root.join(path)).unwrap_or_else(|_| panic!("{path}"));
    let ble = read("crates/ratspeak-tauri/src/commands/ble.rs");

    let pause = rust_function_block(&ble, "pause_ble_peer");
    assert!(pause.contains("teardown_ble_peer_runtime(state).await"));
    assert!(!pause.contains("set_setting"));
    let restore = rust_function_block(&ble, "restore_ble_peer_if_requested");
    let paused = restore
        .find("lifecycle.ble_peer_paused(now_unix_secs())")
        .expect("restore checks the pause");
    let spawn = restore
        .find("spawn_enable_ble_peer_task(state, activity_fence, duration_secs, expires_at);")
        .expect("restore spawns");
    assert!(paused < spawn);
    let expiry = rust_function_block(&ble, "schedule_ble_peer_expiry");
    assert!(
        expiry.contains(
            "while let Some(left) = ble_peer_remaining_secs(expires_at, now_unix_secs())"
        )
    );
    assert!(!expiry.contains("from_secs(duration_secs)"));
    // Switched on alone while paused, it leaves Pause all's set.
    let enable = rust_function_block(&ble, "enable_ble_peer_interface");
    assert!(enable.contains("forget_paused_ble_peer(&state_arc);"));
    assert!(enable.contains("BLE_PEER_DURATION_SETTING"));
    let duration = rust_function_block(&ble, "set_ble_peer_duration");
    assert!(duration.contains("return Err(AppError::bad_request(\"Bluetooth Peer is off\"));"));
    assert!(duration.contains("schedule_ble_peer_expiry("));
    assert!(!duration.contains("spawn_enable_ble_peer_task"));
}

/// Private networks: the network identity commands belong to the active
/// identity's network, each change is one restart, and removing it never turns
/// a private announce public. Servers' discovery keys go through the host
/// commands, and every start keeps the key on the profile's identity file.
#[test]
fn private_networks_use_the_network_identity_commands() {
    let root = repo_root();
    let read = |path: &str| read_source(root.join(path)).unwrap_or_else(|_| panic!("{path}"));
    let commands = read("crates/ratspeak-tauri/src/commands/network_identity.rs");
    let interfaces = read("crates/ratspeak-tauri/src/commands/interfaces.rs");
    let discovery = read("crates/ratspeak-tauri/src/commands/network_settings.rs");
    let shell = read("src-tauri/src/lib.rs");
    let gate = read("crates/ratspeak-tauri/src/invoke_gate.rs");
    let runtime = read("crates/ratspeak-runtime/src/lib.rs");
    let config = read("crates/ratspeak-runtime/src/rns_config.rs");

    for command in [
        "api_network_identity",
        "create_network_identity",
        "import_network_identity",
        "export_network_identity",
        "remove_network_identity",
    ] {
        assert!(
            commands.contains(&format!("pub async fn {command}(")),
            "{command}"
        );
        assert!(
            shell.contains(&format!(
                "ratspeak_tauri::commands::network_identity::{command},"
            )),
            "{command} is not registered"
        );
        for list in ["IDENTITY_FREE", "LOCK_FREE"] {
            assert!(
                !gate_list(&gate, list).contains(&command),
                "{list}: {command}"
            );
        }
    }
    for command in [
        "create_network_identity",
        "import_network_identity",
        "remove_network_identity",
    ] {
        assert!(
            rust_function_block(&commands, command)
                .contains("network_ownership::require_local_interfaces(&state)"),
            "{command} must enforce ownership in the backend"
        );
    }
    let change = rust_function_block(&commands, "change");
    assert!(change.contains("restart(state).await"));
    assert!(change.contains("snapshot.restore(config_dir)"));
    let remove = rust_function_block(&commands, "remove_network_identity");
    let refused = remove
        .find("private_discovery_interfaces(")
        .expect("remove checks private interfaces");
    assert!(refused < remove.find("change(&state").expect("remove changes"));

    for command in [
        "add_tcp_server",
        "update_tcp_server",
        "add_backbone_server",
        "update_backbone_server",
    ] {
        let block = rust_function_block(&interfaces, command);
        assert!(block.contains("host_discovery_from_args("), "{command}");
        assert!(block.contains("discovery.config_args()"), "{command}");
        assert!(block.contains("restart_for_server_discovery("), "{command}");
    }
    let validate = rust_function_block(&interfaces, "host_discovery_from_args");
    assert!(validate.contains("\"Create or import a network identity first.\""));
    for writer in [
        "update_tcp_server_with_ifac",
        "update_backbone_server_with_ifac",
    ] {
        assert!(
            rust_function_block(&config, writer).contains("HOST_DISCOVERY_OWNED_KEYS"),
            "{writer}"
        );
    }

    let start = rust_function_block(&runtime, "init_rns_lxmf_inner");
    let settings = start
        .find("rns_config::apply_network_settings(&config_dir")
        .expect("start writes network settings");
    let identity = start
        .find("rns_config::apply_network_identity(&config_dir)")
        .expect("start writes the network identity");
    // The discovery sources accept the identity's own network, so it is written first,
    // and every identity change writes the sources again.
    assert!(identity < settings);
    assert!(
        rust_function_block(&commands, "follow_identity")
            .contains("apply_network_settings(config_dir, &state.network_settings())")
    );
    assert!(
        rust_function_block(&commands, "install").contains("follow_identity(state, &config_dir)?")
    );
    assert!(remove.contains("follow_identity(&state, &config_dir)?"));
    let listing: String = rust_function_block(&discovery, "api_discovered_interfaces")
        .split_whitespace()
        .collect();
    assert!(
        listing.contains("network:handle.network_identity.as_ref().map(|identity|identity.hash)")
    );
}

#[test]
fn shut_down_stops_every_service_then_closes_except_on_ios() {
    let root = repo_root();
    let app = read_source(root.join("src-tauri/src/lib.rs")).expect("app");
    assert!(app.contains("#[cfg(not(target_os = \"ios\"))]\n                shut_down_app,"));
    let command = rust_function_block(&app, "shut_down_app");
    assert!(command.contains("shutdown_core(&app).await;\n        mobile_native::shut_down();"));
    assert!(
        command.contains("app.exit(0);"),
        "desktop's exit runs the same shutdown"
    );
    assert!(app.contains("tauri::async_runtime::block_on(shutdown_core(app));"));
    let gate = read_source(root.join("crates/ratspeak-tauri/src/invoke_gate.rs")).expect("gate");
    assert_eq!(
        gate.matches("\"shut_down_app\",").count(),
        2,
        "with or without an identity, locked or not"
    );
    let bridge = read_source(root.join(
        "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakNativeBridge.kt",
    ))
    .expect("bridge");
    let shut_down = bridge.split("fun shutDown()").nth(1).expect("shutDown");
    assert!(shut_down.contains("RatspeakService.stopActive()"));
    assert!(shut_down.contains("finishAndRemoveTask()"));
    assert!(shut_down.contains("android.os.Process.killProcess(android.os.Process.myPid())"));
}

#[test]
fn linux_tray_reports_left_clicks_and_can_be_turned_off() {
    let root = repo_root();
    // StatusNotifierItem reports a left-click (Activate); AppIndicator reports none, and its
    // library warns that it is deprecated when loaded.
    let manifest = read_source(root.join("src-tauri/Cargo.toml")).expect("manifest");
    let linux = manifest
        .split("[target.'cfg(target_os = \"linux\")'.dependencies]")
        .nth(1)
        .and_then(|tail| tail.split("\n[").next())
        .expect("linux dependencies");
    assert!(linux.contains(
        "tray-icon = { version = \"0.25\", default-features = false, features = [\"ksni\"] }"
    ));
    assert!(!manifest.contains("libloading"));
    let app = read_source(root.join("src-tauri/src/lib.rs")).expect("app");
    assert!(
        !app.contains("desktop_tray_supported"),
        "nothing probes libayatana"
    );
    assert!(!app.contains("libappindicator"));
    let tray = rust_function_block(&app, "install_desktop_tray");
    assert!(tray.contains(".show_menu_on_left_click(false)"));
    assert!(tray.contains("button: MouseButton::Left,"));
    assert!(tray.contains("DESKTOP_TRAY.store(true, std::sync::atomic::Ordering::Release);"));
    // Without a tray, closing the window quits.
    assert!(app.contains("DESKTOP_TRAY.load(std::sync::atomic::Ordering::Acquire)"));
    // The switch: read at start, applied at once, gated like the other window settings.
    assert!(app.contains("if !tray_icon {\n                tracing::info!(\"tray icon off; closing the window quits Ratspeak\");"));
    let switch = rust_function_block(&app, "set_tray_icon");
    assert!(switch.contains("app.remove_tray_by_id(\"ratspeak\");"));
    assert!(switch.contains("install_desktop_tray(&app)"));
    let gate = read_source(root.join("crates/ratspeak-tauri/src/invoke_gate.rs")).expect("gate");
    assert_eq!(gate.matches("\"set_tray_icon\",").count(), 2);
    let settings = read_source(root.join("crates/ratspeak-tauri/src/commands/interfaces.rs"))
        .expect("settings");
    assert!(settings.contains("\"tray_icon\": tray_icon,"));
}

#[test]
fn android_ble_peer_reports_a_link_it_closes_itself() {
    // Android sends no disconnect callback after our own close, and the app forgets a peer
    // only on Disconnected: a dropped write would otherwise leave it shown as connected.
    let client = read_source(repo_root().join(
        "src-tauri/gen/android/app/src/main/java/org/ratspeak/android/RatspeakBlePeerClient.kt",
    ))
    .expect("BLE peer client");
    let cleanup = client
        .split("fun cleanup() {")
        .nth(1)
        .and_then(|tail| tail.split("\n    }\n").next())
        .expect("cleanup");
    assert!(cleanup.contains(
        "if (running.getAndSet(false) && address.isNotEmpty()) nativePeerClientDisconnected(address)"
    ));
    assert!(
        !cleanup.contains("running.set(false)"),
        "exactly one report per live link"
    );
    // The callback path reports only while the link was live, so the two never both fire.
    assert!(client.contains("if (running.getAndSet(false)) {"));
    // A write Android refuses while its queue is full is retried, not taken as a dead link.
    let write = client
        .split("fun writeRx(data: ByteArray): Boolean {")
        .nth(1)
        .and_then(|tail| tail.split("\n    }\n").next())
        .expect("writeRx");
    assert!(write.contains("Thread.sleep(WRITE_REJECT_RETRY_MS)"));
    assert!(write.contains("if (System.nanoTime() >= deadline) {"));
    assert!(client.contains("private const val WRITE_ENQUEUE_TIMEOUT_MS = 1_200L"));
}

/// Reticulum 1.6.1 detaches a hub whose reply fails verification, or one that
/// is blackholed. rns-runtime carries it out; Ratspeak says why on the
/// connection's row, and attaches a saved client again after 30 s, 2 min,
/// then 10 min.
#[test]
fn transport_detaches_reach_the_connection_row_and_come_back() {
    let root = repo_root();
    let read = |path: &str| read_source(root.join(path)).unwrap_or_else(|_| panic!("{path}"));
    let detach = read("crates/ratspeak-runtime/src/interface_detach.rs");
    assert!(detach.contains("handle.subscribe_interface_detaches()"));
    // The runtime keeps its own control channel and carries out the detach.
    assert!(!detach.contains("SetInterfaceControl"));
    assert!(!detach.contains("teardown_interface"));
    assert!(detach.contains(
        "Duration::from_secs(30),\n    Duration::from_secs(120),\n    Duration::from_secs(600),"
    ));
    assert!(detach.contains("DetachReason::InvalidSynthesis => Some(Self::Unverified)"));
    assert!(detach.contains("DetachReason::BlackholedTransport => Some(Self::Blocked)"));
    assert!(detach.contains("if detach.parent_id.is_some() {"));
    assert!(detach.contains("let wait = (cause == DetachCause::Unverified).then("));

    // Each network start follows its runtime's detaches, from the start.
    let runtime = read("crates/ratspeak-runtime/src/lib.rs");
    let start = rust_function_block(&runtime, "init_rns_lxmf_inner");
    let installed = start.find("state.set_rns(rns_mgr)").expect("set_rns");
    let taken = start
        .find("interface_detach::install(&state, &detach_handle, detach_shutdown).await")
        .expect("install");
    assert!(installed < taken);
    let state = read("crates/ratspeak-runtime/src/state.rs");
    assert_eq!(
        state
            .matches("[\"detached\"] = crate::interface_detach::payload(self);")
            .count(),
        2
    );

    // The shell re-attaches from the saved config, as Resume, and only a client still enabled.
    let interfaces = read("crates/ratspeak-tauri/src/commands/interfaces.rs");
    let reattach = rust_function_block(&interfaces, "reattach_interface");
    for needle in [
        "interface_detach::due(state, &request)",
        "\"tcp_client\" | \"backbone_client\"",
        "crate::rns_config::interface_entry_enabled(&entry)",
        "state.begin_interface_lifecycle_operation([&request.name])",
        "spawn_resumable_interface(state, activity_fence, &runtime, Some(&lease))",
        "interface_detach::reattached(state, &request)",
        "interface_detach::reattach_failed(state, &request)",
    ] {
        assert!(reattach.contains(needle), "{needle}");
    }
    for command in ["resume_interface", "pause_interface"] {
        assert!(
            rust_function_block(&interfaces, command)
                .contains("ratspeak_runtime::interface_detach::forget(&state_arc, &name);"),
            "{command}"
        );
    }
    let shell = read("crates/ratspeak-tauri/src/lib.rs");
    assert!(shell.contains("commands::interfaces::spawn_interface_reattacher(&app_state);"));

    // The row's status line says why; a blocked server is off until Resume.
    let modals = read("dashboard/static/js/modals.js");
    assert!(modals.contains("var detached = lastStats.interface_stats.detached || {};"));
    assert!(modals.contains("unverified: 'The server\\u2019s reply failed verification',"));
    assert!(modals.contains("blocked: 'The server is blocked'"));
    let view = read("dashboard/static/js/network_view.js");
    assert!(
        view.contains(
            "var blocked = status === 'pending' && !!live && live.detached === 'blocked';"
        )
    );
}

/// Reticulum 1.6.1 refuses a HEADER_1 announce with no room for a relay's
/// transport id. The name and status caps keep Ratspeak's inside it, and a
/// refusal is shown, not dropped.
#[test]
fn an_announce_too_large_to_relay_is_refused_aloud() {
    let root = repo_root();
    let read = |path: &str| read_source(root.join(path)).unwrap_or_else(|_| panic!("{path}"));
    let lxmf = read("crates/ratspeak-runtime/src/lxmf.rs");
    assert!(lxmf.contains(
        "DeliveryRatchetError::Destination(DestinationError::AnnounceTooLarge(size)) => {"
    ));
    assert_eq!(
        lxmf.matches("if raw.len() + TRANSPORT_ID_BYTES > rns_wire::constants::MTU {")
            .count(),
        2
    );
    assert!(!lxmf.contains("announce packet exceeds Reticulum MTU"));
    assert!(lxmf.contains("<= DELIVERY_ANNOUNCE_APP_DATA_MAX_BYTES\n);"));
    let helpers = read("crates/ratspeak-runtime/src/helpers.rs");
    assert!(helpers.contains("pub const ANNOUNCED_DISPLAY_NAME_MAX_BYTES: usize = 128;"));
    assert!(helpers.contains("pub const ANNOUNCED_STATUS_MAX_BYTES: usize = 50;"));
    let runtime = read("crates/ratspeak-runtime/src/lib.rs");
    assert_eq!(
        runtime.matches("state.warn_announce_too_large();").count(),
        2
    );
    let state = read("crates/ratspeak-runtime/src/state.rs");
    let warn = rust_function_block(&state, "warn_announce_too_large");
    assert!(warn.contains("\"identity_error\""));
    assert!(warn.contains("ANNOUNCE_TOO_LARGE_MESSAGE"));
    let events = read("dashboard/static/js/tauri_events.js");
    assert!(events.contains("RS.listen('identity_error', function(data) {"));
}
