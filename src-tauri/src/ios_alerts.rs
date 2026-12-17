//! iOS: what Ratspeak Core posts for Ratspeak while it is away. On every attach as Ratspeak Core's
//! client this window registers the alerts' title, texts and links: each
//! titled "Ratspeak", messages counted since the person last saw them ("New
//! message received.", then "2 new messages received.") at this window's
//! Previews level (Neither, one alert naming no one; Name only, one per
//! conversation under "Message from Alice."; Name and message, the text
//! under it), registered again whenever Previews changes,
//! a call alert that names the caller unless Hide callers is on, and "Missed
//! call" under the caller's name (Ratspeak's with Hide callers) in its place
//! when it rang out, with Call back and Message; and channels and games, counted per room and per game at the
//! same level: a room on an @-mention of the person, or every post once they
//! turn on Notify for all messages, and a game for every action. A call's links name the caller for CallKit, which rings from
//! the link before the page draws (`ios_calls`). A tapped alert opens one of
//! these links, which wait here, parsed and checked, until the page has
//! opened them (`native_alert_link.js`), as paper links do. Any app can open
//! them too, so a link that rings, answers or places a call acts only with
//! Ratspeak Core's grant (`link_grant`); without it, it only navigates.

pub(crate) mod link_grant;

use std::sync::{Mutex, MutexGuard};

use ratspeak_ipc_client::api::settings::NotificationPreview;
use ratspeak_ipc_client::api::system::{
    CallAlert, CountedAlert, MessageAlert, MissedCallAlert, RegisterClientAlerts,
};
use ratspeak_messenger::alerts::{CALL_HINT, HIDDEN_CALLER, MISSED_CALL};
use serde::Serialize;
use url::Url;

/// Every alert's title.
pub(crate) const APP_NAME: &str = "Ratspeak";
pub(crate) const MESSAGE_TEXT: &str = "New message received.";
/// More than one since the person last saw them; Ratspeak Core fills in the count.
pub(crate) const MESSAGES_TEXT: &str = "{count} new messages received.";
pub(crate) const MESSAGE_TAP: &str = "ratspeak://open?kind=message&source={source}&thread={thread}";
/// The count spans conversations: Ratspeak's list of them.
pub(crate) const MESSAGES_TAP: &str = "ratspeak://open?kind=messages";
/// Name only and Name and message: the sender.
pub(crate) const MESSAGE_TITLE: &str = "Message from {name}.";
pub(crate) const CALL_TEXT: &str = "Incoming call from {name}";
/// The caller's address and name, so Ratspeak's first paint is the ringing call, named.
pub(crate) const CALL_TAP: &str =
    "ratspeak://open?kind=call&call={call}&source={source}&name={name}";
/// Hide callers: the link names no one either.
pub(crate) const CALL_TAP_HIDDEN: &str = "ratspeak://open?kind=call&call={call}";
pub(crate) const CALL_ANSWER: &str = "ratspeak://answer?call={call}&source={source}&name={name}";
pub(crate) const MISSED_TAP: &str = "ratspeak://open?kind=missed&source={source}";
/// A missed call's title: its caller.
pub(crate) const MISSED_TITLE: &str = "{name}";
pub(crate) const MISSED_CALL_BACK: &str = "ratspeak://call?to={source}";
pub(crate) const MISSED_MESSAGE: &str = "ratspeak://open?kind=message&source={source}&thread=";
/// The longest caller's name a link may carry.
pub(crate) const MAX_LINK_NAME: usize = 64;
pub(crate) const CHANNEL_TEXT: &str = "New channel message.";
pub(crate) const CHANNELS_TEXT: &str = "{count} new channel messages.";
/// `{room}` is the room's name as UTF-8 hex, as Ratspeak Core fills it in.
pub(crate) const CHANNEL_TAP: &str = "ratspeak://open?kind=channel&hub={hub}&room={room}";
pub(crate) const CHANNELS_TAP: &str = "ratspeak://open?kind=channels";
pub(crate) const CHANNEL_TITLE: &str = "{name} in {room}";
pub(crate) const CHANNEL_MENTION: &str = "{name} mentioned you in {room}";
pub(crate) const GAME_TEXT: &str = "New game activity.";
pub(crate) const GAMES_TEXT: &str = "{count} game updates.";
pub(crate) const GAME_TAP: &str = "ratspeak://open?kind=game&session={session}";
pub(crate) const GAMES_TAP: &str = "ratspeak://open?kind=games";
pub(crate) const GAME_TITLE: &str = "{name} in {game}";
pub(crate) const GAME_CHALLENGE: &str = "{name} challenged you to {game}";
/// Copied into the group's `Library/Sounds`, where the tunnel finds it.
pub(crate) const CALL_SOUND: &str = "ratspeak-call.caf";

/// What this window asks Ratspeak Core to post. A named call says a tap
/// answers or declines; Hide callers names no one and offers no Answer, since
/// answering would reveal who, and needs no hint; Decline stays.
/// A call that rang out is replaced by "Missed call" under the caller's name
/// (Ratspeak's with Hide callers); a tap opens the caller's conversation, and
/// Call back and Message do what they say.
pub(crate) fn registration(
    hide_callers: bool,
    sound: bool,
    preview: NotificationPreview,
) -> RegisterClientAlerts {
    RegisterClientAlerts {
        app_name: Some(APP_NAME.into()),
        message: Some(MessageAlert {
            text: MESSAGE_TEXT.into(),
            tap: MESSAGE_TAP.into(),
            plural: Some(MESSAGES_TEXT.into()),
            tap_many: Some(MESSAGES_TAP.into()),
            title: Some(MESSAGE_TITLE.into()),
            preview: Some(preview),
        }),
        call: Some(CallAlert {
            text: if hide_callers {
                HIDDEN_CALLER
            } else {
                CALL_TEXT
            }
            .into(),
            hint: (!hide_callers).then(|| CALL_HINT.into()),
            tap: if hide_callers {
                CALL_TAP_HIDDEN
            } else {
                CALL_TAP
            }
            .into(),
            answer: (!hide_callers).then(|| CALL_ANSWER.into()),
            decline: true,
            sound: sound.then(|| CALL_SOUND.into()),
            missed: Some(MissedCallAlert {
                text: MISSED_CALL.into(),
                tap: MISSED_TAP.into(),
                title: (!hide_callers).then(|| MISSED_TITLE.into()),
                call_back: Some(MISSED_CALL_BACK.into()),
                message: Some(MISSED_MESSAGE.into()),
            }),
        }),
        channel: Some(CountedAlert {
            text: CHANNEL_TEXT.into(),
            plural: CHANNELS_TEXT.into(),
            tap: CHANNEL_TAP.into(),
            tap_many: Some(CHANNELS_TAP.into()),
            title: Some(CHANNEL_TITLE.into()),
            mention: Some(CHANNEL_MENTION.into()),
            preview: Some(preview),
        }),
        game: Some(CountedAlert {
            text: GAME_TEXT.into(),
            plural: GAMES_TEXT.into(),
            tap: GAME_TAP.into(),
            tap_many: Some(GAMES_TAP.into()),
            title: Some(GAME_TITLE.into()),
            mention: Some(GAME_CHALLENGE.into()),
            preview: Some(preview),
        }),
    }
}

/// A link a tapped alert opened.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum AlertLink {
    /// A conversation: Main with an empty thread, else a side conversation.
    Message { source: String, thread: String },
    /// The ringing call, not answered; `name` is the caller's for CallKit, `from` their address.
    Call {
        call: String,
        name: Option<String>,
        from: Option<String>,
    },
    /// Answer from the alert.
    Answer {
        call: String,
        name: Option<String>,
        from: Option<String>,
    },
    /// A call that rang out: the caller's conversation, else call history.
    Missed { source: String },
    /// A missed call's Call back.
    CallBack { to: String },
    /// Messages from more than one conversation: the list of them.
    Messages,
    /// A room: its hub and its name as UTF-8 hex.
    Channel { hub: String, room: String },
    /// Posts in more than one room: Channels.
    Channels,
    /// A game session.
    Game { session: String },
    /// Actions in more than one game: Games.
    Games,
}

/// A caller's name a link carries: at most 64 characters, none of them
/// control characters; an empty one is none.
fn link_name(value: Option<&str>) -> Option<Option<String>> {
    let Some(value) = value else {
        return Some(None);
    };
    if value.chars().count() > MAX_LINK_NAME || value.chars().any(char::is_control) {
        return None;
    }
    let value = value.trim();
    Some((!value.is_empty()).then(|| value.to_owned()))
}

fn hex(value: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&value.len())
        && value.len().is_multiple_of(2)
        && value
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

impl AlertLink {
    /// `ratspeak://open?kind=message&source=<32 hex>&thread=<hex or empty>`,
    /// `ratspeak://open?kind=call&call=<32 hex>[&source=<32 hex>][&name=…]`,
    /// `ratspeak://open?kind=missed&source=<32 hex>`,
    /// `ratspeak://answer?call=<32 hex>[&source=<32 hex>][&name=…]` or
    /// `ratspeak://call?to=<32 hex>`, each key once and no other.
    pub(crate) fn parse(link: &str) -> Option<Self> {
        let url = Url::parse(link).ok()?;
        if url.scheme() != "ratspeak"
            || !matches!(url.path(), "" | "/")
            || url.fragment().is_some()
            || url.username() != ""
            || url.port().is_some()
        {
            return None;
        }
        let mut pairs: Vec<(String, String)> = Vec::new();
        for (key, value) in url.query_pairs() {
            if pairs.iter().any(|(seen, _)| *seen == key) {
                return None;
            }
            pairs.push((key.into_owned(), value.into_owned()));
        }
        let get = |name: &str| {
            pairs
                .iter()
                .find(|(key, _)| key == name)
                .map(|(_, value)| value.as_str())
        };
        let keys = |allowed: &[&str]| pairs.iter().all(|(key, _)| allowed.contains(&key.as_str()));
        let call = |keys_ok: bool| {
            let call = get("call")?;
            (keys_ok && hex(call, 32, 32)).then(|| call.to_owned())
        };
        // A call's caller, when the link names them.
        let from = || match get("source") {
            None => Some(None),
            Some(source) => hex(source, 32, 32).then(|| Some(source.to_owned())),
        };
        match (url.host_str()?, get("kind")) {
            ("open", Some("message")) if keys(&["kind", "source", "thread"]) => {
                let source = get("source")?;
                let thread = get("thread").unwrap_or("");
                (hex(source, 32, 32) && (thread.is_empty() || hex(thread, 2, 128))).then(|| {
                    Self::Message {
                        source: source.to_owned(),
                        thread: thread.to_owned(),
                    }
                })
            }
            ("open", Some("call")) => {
                let (name, from) = (link_name(get("name"))?, from()?);
                call(keys(&["kind", "call", "source", "name"])).map(|call| Self::Call {
                    call,
                    name,
                    from,
                })
            }
            ("open", Some("messages")) if keys(&["kind"]) => Some(Self::Messages),
            ("open", Some("channel")) if keys(&["kind", "hub", "room"]) => {
                let (hub, room) = (get("hub")?, get("room")?);
                (hex(hub, 32, 32) && hex(room, 2, 512)).then(|| Self::Channel {
                    hub: hub.to_owned(),
                    room: room.to_owned(),
                })
            }
            ("open", Some("channels")) if keys(&["kind"]) => Some(Self::Channels),
            ("open", Some("game")) if keys(&["kind", "session"]) => {
                let session = get("session")?;
                hex(session, 16, 16).then(|| Self::Game {
                    session: session.to_owned(),
                })
            }
            ("open", Some("games")) if keys(&["kind"]) => Some(Self::Games),
            ("open", Some("missed")) if keys(&["kind", "source"]) => {
                let source = get("source")?;
                hex(source, 32, 32).then(|| Self::Missed {
                    source: source.to_owned(),
                })
            }
            ("answer", None) => {
                let (name, from) = (link_name(get("name"))?, from()?);
                call(keys(&["call", "source", "name"])).map(|call| Self::Answer {
                    call,
                    name,
                    from,
                })
            }
            ("call", None) if keys(&["to"]) => {
                let to = get("to")?;
                hex(to, 32, 32).then(|| Self::CallBack { to: to.to_owned() })
            }
            _ => None,
        }
    }

    /// The page's notification route (`_routeNotificationTap`).
    pub(crate) fn route(&self) -> String {
        match self {
            Self::Message { source, thread } if thread.is_empty() => format!("lxmf:{source}"),
            Self::Message { source, thread } => format!("lxmf:{source}:{thread}"),
            Self::Call { call, .. } | Self::Answer { call, .. } => format!("lxst:{call}"),
            Self::Missed { source } => format!("missed:{source}"),
            Self::CallBack { to } => format!("callback:{to}"),
            Self::Messages => "view:messages".into(),
            Self::Channel { hub, room } => format!("channels:{hub}:{room}"),
            Self::Channels => "view:channels".into(),
            Self::Game { session } => format!("lrgp:{session}"),
            Self::Games => "view:games".into(),
        }
    }

    /// Without Ratspeak Core's grant a link only navigates: Call back opens
    /// the caller's conversation, or Calls, as a missed call does; a call's
    /// links open its conversation, or Calls, and never ring (`enqueue`).
    pub(crate) fn route_for(&self, granted: bool) -> String {
        match self {
            Self::CallBack { to } if !granted => Self::Missed { source: to.clone() }.route(),
            _ => self.route(),
        }
    }
}

/// The pending link, its revision, and whether Ratspeak Core granted it.
type Pending = (u64, AlertLink, bool);

#[derive(Default)]
pub(crate) struct NativeAlertLinkInbox {
    state: Mutex<(u64, Option<Pending>)>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct NativeAlertLink {
    /// Opaque, echoed back in the acknowledgement.
    revision: String,
    route: String,
    answer: bool,
}

impl NativeAlertLinkInbox {
    fn state(&self) -> MutexGuard<'_, (u64, Option<Pending>)> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Keep the newest alert link and whether it was granted; them, when the
    /// pending one changed. The same link again (a cold start reports it
    /// twice) changes nothing unless it brings the grant the pending one lacked.
    pub(crate) fn accept<'a>(
        &self,
        links: impl IntoIterator<Item = (&'a str, bool)>,
    ) -> Option<(AlertLink, bool)> {
        let (latest, granted) = links
            .into_iter()
            .filter_map(|(link, granted)| Some((AlertLink::parse(link)?, granted)))
            .last()?;
        let mut state = self.state();
        if state
            .1
            .as_ref()
            .is_some_and(|(_, pending, had)| *pending == latest && (*had || !granted))
        {
            return None;
        }
        let revision = state.0.checked_add(1)?;
        state.0 = revision;
        state.1 = Some((revision, latest.clone(), granted));
        Some((latest, granted))
    }

    fn peek(&self) -> Option<NativeAlertLink> {
        self.state()
            .1
            .as_ref()
            .map(|(revision, link, granted)| NativeAlertLink {
                revision: revision.to_string(),
                route: link.route_for(*granted),
                answer: *granted && matches!(link, AlertLink::Answer { .. }),
            })
    }

    fn acknowledge(&self, revision: &str) -> bool {
        let mut state = self.state();
        let accepted = state
            .1
            .as_ref()
            .is_some_and(|(pending, _, _)| pending.to_string() == revision);
        if accepted {
            state.1 = None;
        }
        accepted
    }
}

#[cfg(target_os = "ios")]
pub(crate) use glue::*;

#[cfg(target_os = "ios")]
mod glue {
    use ratspeak_ipc_client::api::settings::GetNotificationSettings;
    use ratspeak_ipc_client::api::{events, Event};
    use ratspeak_shell::Shell;
    use tauri::{AppHandle, Emitter, Manager};

    use super::*;

    const NATIVE_ALERT_LINK_AVAILABLE: &str = "native_alert_link_available";

    #[tauri::command]
    pub(crate) fn peek_native_alert_link(
        inbox: tauri::State<'_, NativeAlertLinkInbox>,
    ) -> Option<NativeAlertLink> {
        inbox.peek()
    }

    #[tauri::command]
    pub(crate) fn ack_native_alert_link(
        inbox: tauri::State<'_, NativeAlertLinkInbox>,
        revision: String,
    ) -> bool {
        inbox.acknowledge(&revision)
    }

    /// Links from alerts Ratspeak Core posted. A granted call's ring or answer
    /// goes to CallKit at once, before the page draws; the page opens the rest.
    pub(crate) fn enqueue(app: &AppHandle, opened: &[link_grant::Opened]) {
        let inbox = app.state::<NativeAlertLinkInbox>();
        let links = opened
            .iter()
            .map(|opened| (opened.url.as_str(), opened.granted));
        let Some((link, granted)) = inbox.accept(links) else {
            return;
        };
        match &link {
            AlertLink::Call { call, name, from } | AlertLink::Answer { call, name, from }
                if granted =>
            {
                let answer = matches!(link, AlertLink::Answer { .. });
                let (call, name, from) = (call.clone(), name.clone(), from.clone());
                crate::ios_calls::ring_from_link(app, call, name, from, answer);
            }
            AlertLink::Call { .. }
            | AlertLink::Answer { .. }
            | AlertLink::Message { .. }
            | AlertLink::Missed { .. }
            | AlertLink::CallBack { .. }
            | AlertLink::Messages
            | AlertLink::Channel { .. }
            | AlertLink::Channels
            | AlertLink::Game { .. }
            | AlertLink::Games => {}
        }
        let _ = app.emit(NATIVE_ALERT_LINK_AVAILABLE, ());
    }

    /// Register on every attach as Ratspeak Core's client: the host keeps
    /// a registration across restarts, but not one made before an update;
    /// and again at a new Previews level.
    pub(crate) fn install(app: &AppHandle) {
        let Some(shell) = app.try_state::<Shell>() else {
            return;
        };
        ratspeak_shell::observe(app, |app, event| {
            if event.name == events::NotificationPreviewUpdated::NAME {
                let app = app.clone();
                tauri::async_runtime::spawn(async move { register(&app).await });
            }
        });
        let mut states = shell.link.subscribe_state();
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let mut attached = false;
            loop {
                let now = states.borrow_and_update().is_attached();
                if now && !attached {
                    register(&app).await;
                }
                attached = now;
                if states.changed().await.is_err() {
                    break;
                }
            }
        });
    }

    /// Previews or Hide callers changed, or the link attached.
    pub(crate) async fn register(app: &AppHandle) {
        if !crate::ios_client::is_client() {
            return;
        }
        let Some(shell) = app.try_state::<Shell>() else {
            return;
        };
        let sound = crate::ios_calls::alert_sound_ready();
        // Previews and Hide callers as the host keeps them; unread, the most private.
        let (preview, hide) = shell
            .link
            .invoke(&GetNotificationSettings {})
            .await
            .map(|settings| (settings.preview, settings.hide_callers))
            .unwrap_or((NotificationPreview::Neither, true));
        if let Err(error) = shell.link.invoke(&registration(hide, sound, preview)).await {
            tracing::warn!(reason = "register_alerts_failed", code = %error.code, "alerts not registered");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SOURCE: &str = "00112233445566778899aabbccddeeff";
    const CALL: &str = "ffeeddccbbaa99887766554433221100";

    #[test]
    fn the_registration_meets_the_hosts_rules_with_and_without_callers() {
        let shown = registration(false, true, NotificationPreview::Neither);
        assert_eq!(shown.app_name.as_deref(), Some("Ratspeak"));
        let message = shown.message.as_ref().unwrap();
        // The shipped copy, counted by Ratspeak Core.
        assert_eq!(message.text, "New message received.");
        assert!(!message.text.contains(['{', '}']));
        assert_eq!(
            message.plural.as_deref(),
            Some("{count} new messages received.")
        );
        assert_eq!(
            message.tap_many.as_deref(),
            Some("ratspeak://open?kind=messages")
        );
        assert_eq!(message.title.as_deref(), Some("Message from {name}."));
        assert_eq!(message.preview, Some(NotificationPreview::Neither));
        // The level is the window's Previews, as registered each time it changes.
        for level in [
            NotificationPreview::NameOnly,
            NotificationPreview::NameAndMessage,
        ] {
            let at = registration(false, true, level);
            assert_eq!(at.message.unwrap().preview, Some(level));
        }
        assert_eq!(
            message.tap,
            "ratspeak://open?kind=message&source={source}&thread={thread}"
        );
        let call = shown.call.as_ref().unwrap();
        assert_eq!(call.text, "Incoming call from {name}");
        assert_eq!(call.hint.as_deref(), Some("Tap to answer or decline"));
        let hint = call.hint.as_deref().unwrap();
        assert!(
            hint.len() <= 256 && !hint.contains(['{', '}']) && !hint.chars().any(char::is_control)
        );
        assert_eq!(
            call.tap,
            "ratspeak://open?kind=call&call={call}&source={source}&name={name}"
        );
        assert_eq!(
            call.answer.as_deref(),
            Some("ratspeak://answer?call={call}&source={source}&name={name}")
        );
        assert!(call.decline);
        assert_eq!(call.sound.as_deref(), Some("ratspeak-call.caf"));

        let hidden = registration(true, false, NotificationPreview::Neither);
        let call = hidden.call.as_ref().unwrap();
        assert_eq!(call.text, "Incoming call – tap to see who!");
        assert!(!call.text.contains(['{', '}']));
        assert_eq!(call.answer, None, "answering would show who");
        assert_eq!(
            call.tap, "ratspeak://open?kind=call&call={call}",
            "nor does its link"
        );
        assert_eq!(call.hint, None, "its text already says to tap");
        assert!(call.decline);
        assert_eq!(call.sound, None);
        assert_eq!(hidden.message, shown.message);
        assert_eq!(hidden.app_name, shown.app_name);
        for link in [&message.tap, &call.tap, CALL_ANSWER, MISSED_TAP] {
            assert!(link.len() <= 512 && link.starts_with("ratspeak://"));
        }
    }

    #[test]
    fn a_call_that_rang_out_is_registered_as_missed_naming_the_caller_unless_hidden() {
        use serde_json::json;
        for hide in [false, true] {
            let sent = serde_json::to_value(registration(hide, true, NotificationPreview::Neither))
                .unwrap();
            let mut missed = json!({
                "text": "Missed call",
                "tap": "ratspeak://open?kind=missed&source={source}",
                "call_back": "ratspeak://call?to={source}",
                "message": "ratspeak://open?kind=message&source={source}&thread=",
            });
            if !hide {
                missed["title"] = json!("{name}");
            }
            assert_eq!(sent["call"]["missed"], missed, "hide {hide}");
            assert_eq!(sent["call"]["decline"], json!(true));
        }
        let hidden =
            serde_json::to_value(registration(true, false, NotificationPreview::Neither)).unwrap();
        assert!(hidden["call"].get("answer").is_none() && hidden["call"].get("sound").is_none());
    }

    // Channels and games, counted per room and per game at Previews' level.
    #[test]
    fn channels_and_games_are_registered_at_the_same_level() {
        for level in [
            NotificationPreview::Neither,
            NotificationPreview::NameOnly,
            NotificationPreview::NameAndMessage,
        ] {
            let at = registration(false, true, level);
            let channel = at.channel.unwrap();
            assert_eq!(channel.text, "New channel message.");
            assert_eq!(channel.plural, "{count} new channel messages.");
            assert_eq!(
                channel.tap,
                "ratspeak://open?kind=channel&hub={hub}&room={room}"
            );
            assert_eq!(
                channel.tap_many.as_deref(),
                Some("ratspeak://open?kind=channels")
            );
            assert_eq!(channel.title.as_deref(), Some("{name} in {room}"));
            assert_eq!(
                channel.mention.as_deref(),
                Some("{name} mentioned you in {room}")
            );
            assert_eq!(channel.preview, Some(level));
            let game = at.game.unwrap();
            assert_eq!(game.text, "New game activity.");
            assert_eq!(game.tap, "ratspeak://open?kind=game&session={session}");
            assert_eq!(game.tap_many.as_deref(), Some("ratspeak://open?kind=games"));
            assert_eq!(
                game.mention.as_deref(),
                Some("{name} challenged you to {game}")
            );
            assert_eq!(game.preview, Some(level));
        }
        // What Ratspeak Core fills in, opened where the page opens a tapped alert.
        let hub = "11".repeat(16);
        let room = "23676f";
        let link = format!("ratspeak://open?kind=channel&hub={hub}&room={room}");
        assert_eq!(
            AlertLink::parse(&link).map(|link| link.route()),
            Some(format!("channels:{hub}:{room}"))
        );
        assert_eq!(
            AlertLink::parse("ratspeak://open?kind=game&session=0123456789abcdef")
                .map(|link| link.route()),
            Some("lrgp:0123456789abcdef".into())
        );
        for (link, route) in [
            ("ratspeak://open?kind=channels", "view:channels"),
            ("ratspeak://open?kind=games", "view:games"),
        ] {
            assert_eq!(
                AlertLink::parse(link).map(|link| link.route()).as_deref(),
                Some(route)
            );
        }
        for bad in [
            format!("ratspeak://open?kind=channel&hub={hub}&room=xyz"),
            format!("ratspeak://open?kind=channel&hub={hub}&room=abc"),
            format!("ratspeak://open?kind=channel&hub=12&room={room}"),
            format!("ratspeak://open?kind=channel&hub={hub}&room={room}&extra=1"),
            "ratspeak://open?kind=game&session=0123".into(),
            "ratspeak://open?kind=games&session=0123456789abcdef".into(),
        ] {
            assert_eq!(AlertLink::parse(&bad), None, "{bad}");
        }
    }

    #[test]
    fn alert_links_parse_only_with_their_keys_and_checked_hex() {
        let open = |query: &str| AlertLink::parse(&format!("ratspeak://open?{query}"));
        assert_eq!(
            open(&format!("kind=message&source={SOURCE}&thread=")),
            Some(AlertLink::Message {
                source: SOURCE.into(),
                thread: String::new()
            })
        );
        assert_eq!(
            open(&format!("kind=message&source={SOURCE}&thread=0a1b"))
                .unwrap()
                .route(),
            format!("lxmf:{SOURCE}:0a1b")
        );
        assert_eq!(
            open(&format!("kind=message&source={SOURCE}"))
                .unwrap()
                .route(),
            format!("lxmf:{SOURCE}")
        );
        assert_eq!(
            open(&format!("kind=call&call={CALL}")),
            Some(AlertLink::Call {
                call: CALL.into(),
                name: None,
                from: None
            })
        );
        assert_eq!(
            open(&format!(
                "kind=call&call={CALL}&name=Jo%20Lindqvist%20%26%20Co"
            )),
            Some(AlertLink::Call {
                call: CALL.into(),
                name: Some("Jo Lindqvist & Co".into()),
                from: None
            })
        );
        assert_eq!(
            open(&format!("kind=call&call={CALL}&name=")),
            Some(AlertLink::Call {
                call: CALL.into(),
                name: None,
                from: None
            }),
            "an empty name is none"
        );
        assert_eq!(
            AlertLink::parse(&format!("ratspeak://answer?call={CALL}")),
            Some(AlertLink::Answer {
                call: CALL.into(),
                name: None,
                from: None
            })
        );
        assert_eq!(
            AlertLink::parse(&format!("ratspeak://answer?call={CALL}&name=%C3%89lise")),
            Some(AlertLink::Answer {
                call: CALL.into(),
                name: Some("Élise".into()),
                from: None
            })
        );
        assert_eq!(
            open(&format!("kind=call&call={CALL}&source={SOURCE}&name=Jo")),
            Some(AlertLink::Call {
                call: CALL.into(),
                name: Some("Jo".into()),
                from: Some(SOURCE.into())
            }),
            "the caller's address, for the first paint"
        );
        assert_eq!(
            AlertLink::parse(&format!("ratspeak://answer?call={CALL}&source={SOURCE}")),
            Some(AlertLink::Answer {
                call: CALL.into(),
                name: None,
                from: Some(SOURCE.into())
            })
        );
        assert_eq!(
            AlertLink::Answer {
                call: CALL.into(),
                name: None,
                from: None
            }
            .route(),
            format!("lxst:{CALL}")
        );
        assert_eq!(
            AlertLink::parse(&format!("ratspeak://call?to={SOURCE}")),
            Some(AlertLink::CallBack { to: SOURCE.into() })
        );
        assert_eq!(
            AlertLink::CallBack { to: SOURCE.into() }.route(),
            format!("callback:{SOURCE}")
        );
        assert_eq!(open("kind=messages"), Some(AlertLink::Messages));
        assert_eq!(AlertLink::Messages.route(), "view:messages");
        assert_eq!(open(&format!("kind=messages&source={SOURCE}")), None);
        assert!(open(&format!("kind=call&call={CALL}&name={}", "x".repeat(64))).is_some());
        assert_eq!(
            open(&format!("kind=missed&source={SOURCE}"))
                .unwrap()
                .route(),
            format!("missed:{SOURCE}")
        );
        let upper = SOURCE.to_uppercase();
        for bad in [
            format!("kind=message&source={upper}&thread="),
            format!("kind=message&source={}&thread=", &SOURCE[..30]),
            format!("kind=message&source={SOURCE}&thread=abc"),
            format!("kind=message&source={SOURCE}&thread={}", "ab".repeat(65)),
            format!("kind=message&source={SOURCE}&source={SOURCE}"),
            format!("kind=message&source={SOURCE}&call={CALL}"),
            format!("kind=call&call={CALL}&source={}", &SOURCE[..30]),
            format!("kind=call&call={CALL}&source={upper}"),
            format!("kind=call&call={}", &CALL[..31]),
            format!("kind=game&call={CALL}"),
            format!("kind=missed&source={SOURCE}&call={CALL}"),
            format!("kind=missed&source={}", &SOURCE[..30]),
            format!("call={CALL}"),
            format!("kind=call&call={CALL}&name={}", "x".repeat(65)),
            format!("kind=call&call={CALL}&name=Jo%0ALindqvist"),
            format!("kind=call&call={CALL}&name=Jo&name=Al"),
            format!("kind=message&source={SOURCE}&name=Jo"),
        ] {
            assert_eq!(open(&bad), None, "{bad}");
        }
        for bad in [
            format!("ratspeak://answer?call={CALL}&kind=call"),
            format!("ratspeak://answer/x?call={CALL}"),
            format!("ratspeak://answer?call={CALL}#frag"),
            format!("ratspeak://channel?call={CALL}"),
            format!("ratspeak://call?to={}", &SOURCE[..30]),
            format!("ratspeak://call?to={SOURCE}&call={CALL}"),
            format!("ratspeak://call?source={SOURCE}"),
            format!("ratspeak://answer?call={CALL}&name=a%7Fb"),
            format!("lxm://answer?call={CALL}"),
            format!("https://open?kind=call&call={CALL}"),
            "ratspeak://open".into(),
        ] {
            assert_eq!(AlertLink::parse(&bad), None, "{bad}");
        }
    }

    #[test]
    fn the_inbox_keeps_the_newest_link_until_the_page_opens_it() {
        let inbox = NativeAlertLinkInbox::default();
        let call = format!("ratspeak://open?kind=call&call={CALL}");
        let answer = format!("ratspeak://answer?call={CALL}");
        fn granted(link: &str) -> (&str, bool) {
            (link, true)
        }
        assert!(inbox
            .accept([("ratspeak://channel?v=1", true), ("lxm://abc", true)])
            .is_none());
        assert!(inbox.peek().is_none());
        assert!(inbox.accept([granted(&call)]).is_some());
        assert!(
            inbox.accept([granted(&call)]).is_none(),
            "the same link coalesces"
        );
        assert!(
            inbox.accept([(call.as_str(), false)]).is_none(),
            "a cold start's second, ungranted report keeps the grant"
        );
        assert_eq!(
            inbox.accept([granted(&call), granted(&answer)]),
            Some((
                AlertLink::Answer {
                    call: CALL.into(),
                    name: None,
                    from: None
                },
                true
            ))
        );
        let delivery = inbox.peek().unwrap();
        assert!(delivery.answer);
        assert_eq!(delivery.route, format!("lxst:{CALL}"));
        assert!(
            !inbox.acknowledge("1"),
            "an older revision acknowledges nothing"
        );
        assert!(inbox.acknowledge(&delivery.revision));
        assert!(inbox.peek().is_none());
    }

    /// Any app can open these links: without Ratspeak Core's grant none rings,
    /// answers or places a call, and each still opens somewhere sensible.
    #[test]
    fn an_ungranted_link_only_navigates() {
        let inbox = NativeAlertLinkInbox::default();
        let back = format!("ratspeak://call?to={SOURCE}");
        assert_eq!(
            inbox.accept([(back.as_str(), false)]),
            Some((AlertLink::CallBack { to: SOURCE.into() }, false))
        );
        let delivery = inbox.peek().unwrap();
        assert_eq!(
            delivery.route,
            format!("missed:{SOURCE}"),
            "the caller's conversation, or Calls, never the call"
        );
        // Ratspeak Core's own link for the same Call back, after a forged one, still calls.
        assert!(inbox.accept([(back.as_str(), true)]).is_some());
        let granted = inbox.peek().unwrap();
        assert_eq!(granted.route, format!("callback:{SOURCE}"));
        assert_ne!(
            granted.revision, delivery.revision,
            "the page opens it anew"
        );
        assert!(inbox.acknowledge(&granted.revision));

        let answer = format!("ratspeak://answer?call={CALL}&source={SOURCE}");
        assert!(inbox.accept([(answer.as_str(), false)]).is_some());
        let delivery = inbox.peek().unwrap();
        assert!(!delivery.answer);
        assert_eq!(delivery.route, format!("lxst:{CALL}"));
        assert!(inbox.acknowledge(&delivery.revision));
        // Navigation links need no grant.
        let message = format!("ratspeak://open?kind=message&source={SOURCE}&thread=");
        assert!(inbox.accept([(message.as_str(), false)]).is_some());
        assert_eq!(inbox.peek().unwrap().route, format!("lxmf:{SOURCE}"));
        for (link, granted) in [
            (
                AlertLink::Missed {
                    source: SOURCE.into(),
                },
                false,
            ),
            (AlertLink::Messages, false),
            (AlertLink::CallBack { to: SOURCE.into() }, true),
        ] {
            assert_eq!(link.route_for(granted), link.route());
        }
    }

    /// A tapped alert's link as Ratspeak Core opens it, with its grant, and the
    /// same link from any other app.
    #[test]
    fn a_granted_link_reaches_the_inbox_granted_and_a_forged_one_does_not() {
        let dir = std::env::temp_dir().join(format!("ratspeak-alert-grant-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let token = "ab".repeat(32);
        let link = format!("ratspeak://call?to={SOURCE}");
        let now = std::time::SystemTime::now();
        let created = now
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs_f64();
        std::fs::write(
            dir.join(link_grant::FILE),
            serde_json::json!({ "token": token, "link": link, "created": created }).to_string(),
        )
        .unwrap();
        let urls = [
            Url::parse(&link).unwrap(),
            Url::parse(&format!("{link}&auth={token}")).unwrap(),
        ];
        let opened = link_grant::open(Some(&dir), &urls, now);
        let _ = std::fs::remove_dir_all(&dir);
        let inbox = NativeAlertLinkInbox::default();
        let accepted = inbox.accept(
            opened[..1]
                .iter()
                .map(|opened| (opened.url.as_str(), opened.granted)),
        );
        assert_eq!(accepted.map(|(_, granted)| granted), Some(false));
        let accepted = inbox.accept(
            opened[1..]
                .iter()
                .map(|opened| (opened.url.as_str(), opened.granted)),
        );
        assert_eq!(
            accepted,
            Some((AlertLink::CallBack { to: SOURCE.into() }, true))
        );
        assert_eq!(inbox.peek().unwrap().route, format!("callback:{SOURCE}"));
    }
}
