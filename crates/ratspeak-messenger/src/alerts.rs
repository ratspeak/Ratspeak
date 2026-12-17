//! Ratspeak's alerts. The host reports what may want the
//! user's attention and alerts no one; Ratspeak words each alert, shows what
//! Previews allows (the same on every platform: Neither
//! counts new messages in one alert, Name only counts them per conversation
//! under the sender's name, Name and message shows the text; a call names its
//! caller unless Hide callers is on, the same rule as on iPhone, where
//! Ratspeak Core posts), posts it only
//! while no window of its own is on screen (on screen the page shows its own
//! toast), and withdraws its alerts when the identity switches or locks.
//! Each platform's poster (the desktop window, Android's resident client)
//! drives these rules.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, MutexGuard, PoisonError};

use crate::api::attention::Attention;
use crate::api::settings::NotificationPreview;
use crate::api::voice::{CallDirection, CallEvent, CallHistory, CallOutcome, CallUpdate};
use crate::api::{Event, events};

/// The name an alert shows when Previews hides the sender.
pub const PRODUCT_NAME: &str = "Ratspeak";
/// A call's alert with Hide callers on (off by default).
pub const HIDDEN_CALLER: &str = "Incoming call – tap to see who!";
/// Hide callers' key in Ratspeak's own `preferences.json`.
pub const HIDE_CALLERS: &str = "hide_callers";
/// A call alert's line under the caller: a tap opens the ringing call.
pub const CALL_HINT: &str = "Tap to answer or decline";
/// What replaces a call alert that rang out, under the caller's name, or
/// under Ratspeak's with Hide callers.
pub const MISSED_CALL: &str = "Missed call";
/// One new message since the person last saw them.
pub const NEW_MESSAGE: &str = "New message received.";
/// Messages from more than one conversation under Neither: the list of them.
pub const MESSAGES_ROUTE: &str = "view:messages";

/// "New message received." for one, "N new messages received." for more.
pub fn messages_received(count: u32) -> String {
    if count <= 1 {
        NEW_MESSAGE.into()
    } else {
        format!("{count} new messages received.")
    }
}

/// The messages each counted alert stands for since the person last saw them:
/// under Neither one alert for every conversation, under Name only one per
/// conversation. A tap or a swipe on an alert ([`Self::seen`]) starts its
/// count over, and Ratspeak on screen ([`Self::clear`]) every count.
#[derive(Default)]
pub struct MessageCounts(Mutex<HashMap<i32, Counted>>);

struct Counted {
    count: u32,
    route: String,
    many: bool,
}

impl MessageCounts {
    fn lock(&self) -> MutexGuard<'_, HashMap<i32, Counted>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// One more message for the alert `id`, from the conversation `route`: its
    /// count, and whether more than one conversation is in it.
    fn add(&self, id: i32, route: &str) -> (u32, bool) {
        let mut counts = self.lock();
        let counted = counts.entry(id).or_insert(Counted {
            count: 0,
            route: route.to_owned(),
            many: false,
        });
        counted.count = counted.count.saturating_add(1);
        counted.many |= counted.route != route;
        counted.route = route.to_owned();
        (counted.count, counted.many)
    }

    /// The person tapped the alert `id` or swiped it away.
    pub fn seen(&self, id: i32) {
        self.lock().remove(&id);
    }

    /// Ratspeak came on screen, or the identity's session ended.
    pub fn clear(&self) {
        self.lock().clear();
    }

    /// Whether `id` is one of the counted alerts.
    pub fn counts(&self, id: i32) -> bool {
        self.lock().contains_key(&id)
    }
}

/// Neither's one alert for every conversation.
pub fn messages_id() -> i32 {
    stable_id("messages", 1_000)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AlertKind {
    Message,
    Channel,
    Game,
    Call,
    /// In place of a call alert that rang out.
    MissedCall,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Alert {
    pub kind: AlertKind,
    pub title: String,
    pub body: String,
    /// What a tap opens, e.g. `lxmf:<hash>`; it also groups alerts.
    pub route: String,
    /// A later alert with the same id replaces the earlier one.
    pub id: i32,
}

/// The identity session alerts belong to. A switch or a lock ends it and
/// withdraws under the lock a post checks it under, so an alert composed
/// across that moment is dropped, never posted after the withdrawal.
#[derive(Default)]
pub struct AlertSession(Mutex<Posted>);

#[derive(Default)]
struct Posted {
    session: u64,
    /// Routes posted in this session; a tap on any other opens nothing.
    routes: HashSet<String>,
}

impl AlertSession {
    fn lock(&self) -> MutexGuard<'_, Posted> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn current(&self) -> u64 {
        self.lock().session
    }

    pub fn end(&self, withdraw: impl FnOnce()) {
        let mut posted = self.lock();
        posted.session += 1;
        posted.routes.clear();
        withdraw();
    }

    /// Runs `post` with whether `started` is still the current session, with
    /// no switch or lock able to come between. When `post` reports that it
    /// posted, `route` becomes one a tap may open.
    pub fn within(&self, started: u64, route: &str, post: impl FnOnce(bool) -> bool) {
        let mut posted = self.lock();
        let same_session = posted.session == started;
        if post(same_session) && same_session {
            posted.routes.insert(route.to_owned());
        }
    }

    /// Whether a tapped alert's route was posted in the current session: an
    /// alert from an ended session (one a platform could not withdraw, or a
    /// tap racing the switch) opens nothing.
    pub fn opens(&self, route: &str) -> bool {
        self.lock().routes.contains(route)
    }
}

/// A switch or a lock ends the identity's session, and its alerts go with it.
pub fn ends_alert_session(event: &str) -> bool {
    event == events::IdentitySwitching::NAME || event == events::HardwareLocked::NAME
}

/// A muted conversation's messages alert no one: no system alert, toast, or
/// sound. Its unread rows still count in its own conversation.
pub fn silenced(attention: &Attention) -> bool {
    matches!(attention, Attention::Message { muted: true, .. })
}

/// With alerts on, no window of Ratspeak's on screen (on screen, the page's
/// toast), and the identity session the alert came from still current.
pub fn should_post(enabled: bool, visible: bool, same_session: bool) -> bool {
    enabled && !visible && same_session
}

/// `attention`'s alert, as Previews allows, counting nothing: a message
/// reads as the first since the person last saw them.
pub fn compose(attention: &Attention, preview: NotificationPreview) -> Alert {
    compose_counted(attention, preview, &MessageCounts::default())
}

/// `attention`'s alert, as Previews allows; a message counts toward its alert
/// in `counts`, so compose one only to post it.
pub fn compose_counted(
    attention: &Attention,
    preview: NotificationPreview,
    counts: &MessageCounts,
) -> Alert {
    let alert = match attention {
        Attention::Message {
            source,
            name,
            text,
            attachment,
            renderer,
            conversation,
            thread,
            ..
        } => {
            // A side conversation's alert opens it and replaces only its own.
            let key = if thread.is_empty() {
                source.clone()
            } else {
                format!("{source}:{thread}")
            };
            let route = format!("lxmf:{key}");
            let title = match conversation {
                Some(conversation) => format!("Message from {name} · {conversation}."),
                None => format!("Message from {name}."),
            };
            let id = stable_id(&key, 1_000);
            return match preview {
                NotificationPreview::NameAndMessage => Alert {
                    kind: AlertKind::Message,
                    title,
                    body: ratspeak_common::message_preview::message_body(
                        text,
                        *renderer,
                        *attachment,
                    ),
                    route,
                    id,
                },
                NotificationPreview::NameOnly => Alert {
                    kind: AlertKind::Message,
                    title,
                    body: messages_received(counts.add(id, &route).0),
                    route,
                    id,
                },
                NotificationPreview::Neither => {
                    let id = messages_id();
                    let (count, many) = counts.add(id, &route);
                    Alert {
                        kind: AlertKind::Message,
                        title: PRODUCT_NAME.into(),
                        body: messages_received(count),
                        route: if many { MESSAGES_ROUTE.into() } else { route },
                        id,
                    }
                }
            };
        }
        Attention::Game {
            session_id,
            game,
            name,
            command,
            new_session,
            ..
        } => {
            let named = !game.trim().is_empty();
            let game = if named { game.as_str() } else { "a game" };
            let challenge = *new_session
                || command.eq_ignore_ascii_case("challenge")
                || command.eq_ignore_ascii_case("invite");
            let (title, body) = if challenge {
                ("Game challenge", format!("{name} challenged you to {game}"))
            } else if command.eq_ignore_ascii_case("move") {
                ("Game update", format!("{name} made a move in {game}"))
            } else if named {
                ("Game update", format!("{name} sent a {game} update"))
            } else {
                ("Game update", format!("{name} sent a game update"))
            };
            Alert {
                kind: AlertKind::Game,
                title: title.into(),
                body,
                route: format!("lrgp:{session_id}"),
                id: stable_id(session_id, 2_000_000),
            }
        }
        Attention::Channel {
            hub,
            room,
            nickname,
            notice,
            text,
            mentioned,
        } => {
            let sender = channel_text(
                nickname.as_deref().unwrap_or(""),
                if *notice { "Channel hub" } else { "Someone" },
                48,
            );
            let room_label = channel_text(room, "channel", 48);
            let title = if *mentioned {
                format!("{sender} mentioned you in {room_label}")
            } else {
                format!("{sender} in {room_label}")
            };
            let encoded_room: String = room.bytes().map(|byte| format!("{byte:02x}")).collect();
            Alert {
                kind: AlertKind::Channel,
                title,
                body: channel_text(text, "New channel activity", 120),
                route: format!("channels:{hub}:{encoded_room}"),
                id: stable_id(&format!("{hub}:{encoded_room}"), 4_000_000),
            }
        }
        Attention::Call { link_id, name, .. } => Alert {
            kind: AlertKind::Call,
            title: format!("Incoming call from {name}"),
            body: CALL_HINT.into(),
            route: format!("lxst:{link_id}"),
            id: stable_id(link_id, 3_000_000),
        },
    };
    with_preview(alert, preview)
}

/// "Missed call" under `caller` (Ratspeak when the ring named no one) in
/// place of `link_id`'s call alert (the same id replaces it). A tap opens
/// the caller's conversation, or call history without one.
pub fn missed_call(link_id: &str, from: &str, caller: &str) -> Alert {
    let caller = caller.trim();
    Alert {
        kind: AlertKind::MissedCall,
        title: if caller.is_empty() {
            PRODUCT_NAME.into()
        } else {
            caller.into()
        },
        body: MISSED_CALL.into(),
        route: format!("missed:{from}"),
        id: stable_id(link_id, 3_000_000),
    }
}

/// The name a call alert showed, for its missed call: none with Hide callers.
pub fn shown_caller(attention: &Attention, hide_callers: bool) -> &str {
    match attention {
        Attention::Call { name, .. } if !hide_callers => name,
        _ => "",
    }
}

/// How a call alert's ringing ended.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RingEnded {
    /// Answered: the alert goes.
    Answered { id: i32 },
    /// The call ended while it rang: missed or declined, as the call log says.
    Stopped {
        id: i32,
        link_id: String,
        from: String,
        /// The name its alert showed, empty when it showed none.
        caller: String,
    },
}

/// The call alert this poster showed, until its ringing ends.
#[derive(Default)]
pub struct Ringing(Mutex<Option<Rang>>);

struct Rang {
    link_id: String,
    from: String,
    caller: String,
    id: i32,
    /// The call service reported it: a snapshot without it means it ended,
    /// not that the snapshot is older than the alert.
    seen: bool,
}

impl Ringing {
    fn lock(&self) -> MutexGuard<'_, Option<Rang>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn rang(&self, link_id: &str, from: &str, caller: &str, id: i32) {
        *self.lock() = Some(Rang {
            link_id: link_id.into(),
            from: from.into(),
            caller: caller.into(),
            id,
            seen: false,
        });
    }

    /// A switch or a lock withdrew every alert.
    pub fn forget(&self) {
        *self.lock() = None;
    }

    pub fn update(&self, update: &CallUpdate) -> Option<RingEnded> {
        let mut ringing = self.lock();
        let rang = ringing.as_mut()?;
        let answered = match update {
            CallUpdate::Snapshot(snapshot) => match &snapshot.active_call {
                Some(call) if call.link_id == rang.link_id => {
                    rang.seen = true;
                    if call.status != "established" && !call.answered {
                        return None;
                    }
                    true
                }
                _ if rang.seen => false,
                _ => return None,
            },
            CallUpdate::Event(CallEvent::Incoming(call)) if call.link_id == rang.link_id => {
                rang.seen = true;
                return None;
            }
            CallUpdate::Event(CallEvent::Terminated { link_id, .. })
                if *link_id == rang.link_id =>
            {
                false
            }
            CallUpdate::Event(_) => return None,
        };
        let Rang {
            link_id,
            from,
            caller,
            id,
            ..
        } = ringing.take()?;
        Some(if answered {
            RingEnded::Answered { id }
        } else {
            RingEnded::Stopped {
                id,
                link_id,
                from,
                caller,
            }
        })
    }
}

/// The call log's newest call is `from`'s, missed: it rang out unanswered,
/// rather than being declined.
pub fn missed_in(history: &CallHistory, from: &str) -> bool {
    history.calls.first().is_some_and(|call| {
        call.direction == CallDirection::Incoming
            && call.outcome == CallOutcome::Missed
            && call.peer == from
    })
}

/// Hide callers: a call's alert says only that someone calls.
pub fn hiding_caller(mut alert: Alert, hide_callers: bool) -> Alert {
    if hide_callers && alert.kind == AlertKind::Call {
        alert.title = HIDDEN_CALLER.into();
        alert.body = String::new();
    }
    alert
}

/// What Previews allows for a channel or a game, in the messages'
/// period-ended style. A call always names the caller.
fn with_preview(mut alert: Alert, preview: NotificationPreview) -> Alert {
    use AlertKind::{Call, Channel, Game, Message, MissedCall};
    match (preview, alert.kind) {
        (NotificationPreview::NameAndMessage, _) | (_, Call | MissedCall | Message) => {}
        (NotificationPreview::NameOnly, Channel) => {
            alert.body = NEW_MESSAGE.into();
        }
        (NotificationPreview::NameOnly, Game) => {}
        (NotificationPreview::Neither, kind) => {
            alert.body = if kind == Game {
                "New game activity."
            } else {
                NEW_MESSAGE
            }
            .into();
            alert.title = PRODUCT_NAME.into();
        }
    }
    alert
}

/// Channel text on one line, control characters dropped, within `limit`.
fn channel_text(value: &str, fallback: &str, limit: usize) -> String {
    let inspected: String = value
        .chars()
        .take(limit.saturating_mul(4).max(limit))
        .map(|ch| if ch.is_control() { ' ' } else { ch })
        .collect();
    let collapsed = inspected.split_whitespace().collect::<Vec<_>>().join(" ");
    let truncated: String = collapsed.chars().take(limit).collect();
    if truncated.is_empty() {
        fallback.into()
    } else {
        truncated
    }
}

/// One id per conversation, game or room, so a newer alert replaces its own.
fn stable_id(key: &str, offset: i32) -> i32 {
    let mut hash: u32 = 0x811c9dc5;
    for byte in key.bytes() {
        hash ^= byte as u32;
        hash = hash.wrapping_mul(0x01000193);
    }
    offset + ((hash >> 1) % 1_000_000) as i32
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(text: &str, attachment: bool) -> Attention {
        Attention::Message {
            source: "ab".repeat(16),
            name: "Alice".into(),
            text: text.into(),
            attachment,
            renderer: None,
            conversation: None,
            thread: String::new(),
            muted: false,
        }
    }

    fn game(command: &str, new_session: bool, game: &str) -> Attention {
        Attention::Game {
            session_id: "0123456789abcdef".into(),
            app_id: "chess".into(),
            game: game.into(),
            from: "feedface".into(),
            name: "Rook".into(),
            command: command.into(),
            new_session,
        }
    }

    fn shown(attention: &Attention, preview: NotificationPreview) -> (String, String) {
        let alert = compose(attention, preview);
        (alert.title, alert.body)
    }

    #[test]
    fn alerts_post_only_when_off_screen_and_in_their_session() {
        assert!(should_post(true, false, true));
        assert!(
            !should_post(true, true, true),
            "on screen, the page shows a toast"
        );
        assert!(!should_post(false, false, true));
        assert!(
            !should_post(true, false, false),
            "a switch or a lock came between"
        );
    }

    #[test]
    fn a_muted_conversation_alerts_no_one() {
        let mut attention = message("hi", false);
        assert!(!silenced(&attention));
        if let Attention::Message { muted, .. } = &mut attention {
            *muted = true;
        }
        assert!(silenced(&attention));
        let call = Attention::Call {
            link_id: "77".repeat(16),
            from: "ab".repeat(16),
            name: "Alice".into(),
        };
        assert!(
            !silenced(&call),
            "only a message's conversation can be muted"
        );
    }

    #[test]
    fn a_post_and_a_withdrawal_never_interleave() {
        let session = AlertSession::default();
        let started = session.current();
        session.within(started, "lxmf:a", |same_session| {
            assert!(same_session);
            assert!(session.0.try_lock().is_err(), "a post holds the session");
            true
        });
        session.end(|| assert!(session.0.try_lock().is_err(), "so does a withdrawal"));
        session.within(started, "lxmf:a", |same_session| {
            assert!(!same_session, "composed before the switch");
            false
        });
    }

    #[test]
    fn a_tap_opens_only_what_this_session_posted() {
        let session = AlertSession::default();
        let first = session.current();
        let route = format!("lxmf:{}", "ab".repeat(16));
        assert!(!session.opens(&route), "nothing was posted");
        session.within(first, &route, |_| false);
        assert!(!session.opens(&route), "an alert that was not posted");
        session.within(first, &route, |_| true);
        assert!(session.opens(&route));
        // A switch ends the session: the first identity's route opens nothing,
        // even where its alert could not be withdrawn.
        session.end(|| {});
        assert!(!session.opens(&route));
        session.within(first, &route, |_| true);
        assert!(!session.opens(&route), "composed before the switch");
        session.within(session.current(), &route, |_| true);
        assert!(session.opens(&route));
    }

    #[test]
    fn a_switch_or_a_lock_withdraws_the_identitys_alerts() {
        assert!(ends_alert_session(events::IdentitySwitching::NAME));
        assert!(ends_alert_session(events::HardwareLocked::NAME));
        // Withdrawn when the switch starts, so nothing waits for it to end.
        assert!(!ends_alert_session(events::IdentitySwitched::NAME));
        assert!(!ends_alert_session(events::Attention::NAME));
    }

    #[test]
    fn a_message_in_another_conversation_names_it() {
        let mut attention = message("hi", false);
        if let Attention::Message {
            conversation,
            thread,
            ..
        } = &mut attention
        {
            *conversation = Some("Work".into());
            *thread = "0a".repeat(16);
        }
        let alert = compose(&attention, NotificationPreview::NameOnly);
        assert_eq!(alert.title, "Message from Alice · Work.");
        assert_eq!(
            alert.route,
            format!("lxmf:{}:{}", "ab".repeat(16), "0a".repeat(16)),
            "the tap opens that conversation"
        );
        let main = compose(&message("hi", false), NotificationPreview::NameOnly);
        assert_ne!(alert.id, main.id, "it does not replace Main's alert");
        let hidden = compose(&attention, NotificationPreview::Neither);
        assert!(!hidden.title.contains("Work"));
    }

    #[test]
    fn a_message_names_its_sender_and_opens_its_conversation() {
        let alert = compose(
            &message("meet at noon", false),
            NotificationPreview::NameAndMessage,
        );
        assert_eq!(alert.kind, AlertKind::Message);
        assert_eq!(alert.title, "Message from Alice.");
        assert_eq!(alert.body, "meet at noon");
        assert_eq!(alert.route, format!("lxmf:{}", "ab".repeat(16)));
        let again = compose(
            &message("later", false),
            NotificationPreview::NameAndMessage,
        );
        assert_eq!(alert.id, again.id, "one per conversation");
    }

    #[test]
    fn a_game_alert_tells_a_challenge_from_a_move() {
        let title_body = |attention| shown(&attention, NotificationPreview::NameAndMessage);
        assert_eq!(
            title_body(game("move", true, "Chess")),
            (
                "Game challenge".into(),
                "Rook challenged you to Chess".into()
            )
        );
        assert_eq!(
            title_body(game("invite", false, "Chess")),
            (
                "Game challenge".into(),
                "Rook challenged you to Chess".into()
            )
        );
        assert_eq!(
            title_body(game("move", false, "Chess")),
            ("Game update".into(), "Rook made a move in Chess".into())
        );
        assert_eq!(
            title_body(game("resign", false, "")),
            ("Game update".into(), "Rook sent a game update".into())
        );
        assert_eq!(
            title_body(game("move", false, "")),
            ("Game update".into(), "Rook made a move in a game".into())
        );
        let first = compose(
            &game("move", false, "Chess"),
            NotificationPreview::NameAndMessage,
        );
        let second = compose(
            &game("move", false, "Chess"),
            NotificationPreview::NameAndMessage,
        );
        assert_eq!(first.id, second.id, "one per session");
        assert_eq!(first.route, "lrgp:0123456789abcdef");
    }

    #[test]
    fn a_channel_alert_names_the_room_and_a_mention() {
        let hub = "11".repeat(16);
        let attention = Attention::Channel {
            hub: hub.clone(),
            room: "general".into(),
            nickname: Some("Scout".into()),
            notice: false,
            text: "@Field Rat\ncheck in".into(),
            mentioned: true,
        };
        let alert = compose(&attention, NotificationPreview::NameAndMessage);
        assert_eq!(alert.kind, AlertKind::Channel);
        assert_eq!(alert.title, "Scout mentioned you in general");
        assert_eq!(alert.body, "@Field Rat check in");
        assert_eq!(alert.route, format!("channels:{hub}:67656e6572616c"));
        let notice = Attention::Channel {
            hub,
            room: "general".into(),
            nickname: None,
            notice: true,
            text: String::new(),
            mentioned: false,
        };
        assert_eq!(
            shown(&notice, NotificationPreview::NameAndMessage),
            (
                "Channel hub in general".into(),
                "New channel activity".into()
            )
        );
    }

    #[test]
    fn a_call_names_its_caller_whatever_previews_say() {
        let call = Attention::Call {
            link_id: "77".repeat(16),
            from: "ab".repeat(16),
            name: "Caller Alice".into(),
        };
        for preview in [
            NotificationPreview::NameAndMessage,
            NotificationPreview::NameOnly,
            NotificationPreview::Neither,
        ] {
            let alert = compose(&call, preview);
            assert_eq!(alert.kind, AlertKind::Call);
            assert_eq!(alert.title, "Incoming call from Caller Alice");
            assert_eq!(alert.body, "Tap to answer or decline");
            assert_eq!(alert.route, format!("lxst:{}", "77".repeat(16)));
        }
    }

    fn ringing_update(link: &str, status: Option<&str>) -> CallUpdate {
        use crate::api::voice::{ActiveCall, CallSnapshot};
        CallUpdate::Snapshot(CallSnapshot {
            external_busy: false,
            pending_link_count: 0,
            audio: None,
            active_call: status.map(|status| ActiveCall {
                link_id: link.into(),
                remote_identity: "cd".repeat(16),
                remote_lxmf_destination: "ab".repeat(16),
                role: "incoming".into(),
                status: status.into(),
                profile: None,
                push_to_talk: false,
                ptt_input_serial: 0,
                answered: status == "established",
                remote_name: None,
            }),
        })
    }

    #[test]
    fn a_ringing_alert_ends_answered_or_stopped_and_a_missed_one_replaces_it() {
        let link = "77".repeat(16);
        let from = "ab".repeat(16);
        let ringing = Ringing::default();
        assert_eq!(
            ringing.update(&ringing_update(&link, None)),
            None,
            "nothing rang"
        );
        let alert = compose(
            &Attention::Call {
                link_id: link.clone(),
                from: from.clone(),
                name: "Alice".into(),
            },
            NotificationPreview::NameAndMessage,
        );
        ringing.rang(&link, &from, "Alice", alert.id);
        assert_eq!(
            ringing.update(&ringing_update(&link, None)),
            None,
            "a snapshot older than the ring"
        );
        assert_eq!(
            ringing.update(&ringing_update(&link, Some("ringing"))),
            None
        );
        assert_eq!(
            ringing.update(&CallUpdate::Event(CallEvent::Terminated {
                link_id: "00".repeat(16),
                reason: None
            })),
            None,
            "another call"
        );
        assert_eq!(
            ringing.update(&ringing_update(&link, Some("established"))),
            Some(RingEnded::Answered { id: alert.id })
        );
        assert_eq!(ringing.update(&ringing_update(&link, None)), None, "once");

        ringing.rang(&link, &from, "Alice", alert.id);
        assert_eq!(
            ringing.update(&CallUpdate::Event(CallEvent::Terminated {
                link_id: link.clone(),
                reason: None
            })),
            Some(RingEnded::Stopped {
                id: alert.id,
                link_id: link.clone(),
                from: from.clone(),
                caller: "Alice".into()
            })
        );
        ringing.rang(&link, &from, "Alice", alert.id);
        ringing.forget();
        assert_eq!(ringing.update(&ringing_update(&link, None)), None);
        ringing.rang(&link, &from, "Alice", alert.id);
        assert_eq!(
            ringing.update(&CallUpdate::Event(CallEvent::Incoming(
                crate::api::voice::IncomingCall {
                    link_id: link.clone(),
                    remote_identity: "cd".repeat(16),
                    remote_lxmf_destination: from.clone(),
                    remote_name: None,
                }
            ))),
            None
        );
        assert!(matches!(
            ringing.update(&ringing_update(&link, None)),
            Some(RingEnded::Stopped { .. })
        ));

        // It names the caller its ring named; Hide callers names no one.
        let missed = missed_call(&link, &from, "Alice");
        assert_eq!(
            (missed.title.as_str(), missed.body.as_str()),
            ("Alice", "Missed call")
        );
        assert_eq!(missed.id, alert.id, "it replaces the ringing alert");
        assert_eq!(missed.route, format!("missed:{from}"));
        assert_eq!(missed.kind, AlertKind::MissedCall);
        assert_eq!(hiding_caller(missed.clone(), true), missed);
        let ring = Attention::Call {
            link_id: link.clone(),
            from: from.clone(),
            name: "Alice".into(),
        };
        assert_eq!(shown_caller(&ring, false), "Alice");
        assert_eq!(shown_caller(&ring, true), "");
        let hidden = missed_call(&link, &from, shown_caller(&ring, true));
        assert_eq!(
            (hidden.title.as_str(), hidden.body.as_str()),
            ("Ratspeak", "Missed call")
        );
        assert!(!format!("{hidden:?}").contains("Alice"));
    }

    #[test]
    fn only_a_call_that_rang_out_is_missed_not_one_declined() {
        use crate::api::voice::CallRecord;
        let from = "ab".repeat(16);
        let record = |peer: &str, direction, outcome| CallRecord {
            id: 1,
            peer: peer.into(),
            name: None,
            direction,
            outcome,
            started_at: 0.0,
            duration_secs: 0,
            seen: false,
        };
        let history = |calls| CallHistory {
            calls,
            missed_unseen: 0,
        };
        assert!(missed_in(
            &history(vec![record(
                &from,
                CallDirection::Incoming,
                CallOutcome::Missed
            )]),
            &from
        ));
        assert!(!missed_in(
            &history(vec![record(
                &from,
                CallDirection::Incoming,
                CallOutcome::Declined
            )]),
            &from
        ));
        assert!(!missed_in(
            &history(vec![record(
                &from,
                CallDirection::Incoming,
                CallOutcome::Answered
            )]),
            &from
        ));
        assert!(!missed_in(
            &history(vec![record(
                &"cd".repeat(16),
                CallDirection::Incoming,
                CallOutcome::Missed
            )]),
            &from
        ));
        assert!(!missed_in(
            &history(vec![record(
                &from,
                CallDirection::Outgoing,
                CallOutcome::NoAnswer
            )]),
            &from
        ));
        assert!(!missed_in(&history(Vec::new()), &from));
    }

    #[test]
    fn hide_callers_names_no_caller_and_leaves_every_other_alert() {
        let call = compose(
            &Attention::Call {
                link_id: "77".repeat(16),
                from: "ab".repeat(16),
                name: "Caller Alice".into(),
            },
            NotificationPreview::NameAndMessage,
        );
        let hidden = hiding_caller(call.clone(), true);
        assert_eq!(hidden.title, "Incoming call – tap to see who!");
        assert!(hidden.body.is_empty());
        assert!(!format!("{hidden:?}").contains("Alice"));
        assert_eq!(
            (hidden.route.as_str(), hidden.id),
            (call.route.as_str(), call.id)
        );
        assert_eq!(hiding_caller(call.clone(), false), call);
        let message = compose(&message("hi", false), NotificationPreview::NameAndMessage);
        assert_eq!(hiding_caller(message.clone(), true), message);
    }

    #[test]
    fn previews_show_what_the_setting_allows() {
        use NotificationPreview::{NameAndMessage, NameOnly, Neither};
        let text = message("meet at noon", false);
        // The shipped copy, word for word.
        assert_eq!(
            shown(&text, NameAndMessage),
            ("Message from Alice.".into(), "meet at noon".into())
        );
        assert_eq!(
            shown(&text, NameOnly),
            ("Message from Alice.".into(), "New message received.".into())
        );
        assert_eq!(
            shown(&text, Neither),
            (PRODUCT_NAME.into(), "New message received.".into())
        );
        let move_alert = game("move", false, "Chess");
        assert_eq!(
            shown(&move_alert, NameOnly),
            ("Game update".into(), "Rook made a move in Chess".into()),
            "a game alert carries no message"
        );
        assert_eq!(
            shown(&move_alert, Neither),
            (PRODUCT_NAME.into(), "New game activity.".into())
        );
        let alert = compose(&text, Neither);
        assert_eq!(
            alert.route,
            format!("lxmf:{}", "ab".repeat(16)),
            "one conversation opens it"
        );
        assert_eq!(
            NotificationPreview::default(),
            Neither,
            "the default is the most private"
        );
    }

    // Neither: one alert for every conversation, counted, its tap the newest conversation or the
    // list; Name only: one counted alert per conversation; Name and message: the text, uncounted.
    // A tap or swipe starts an alert's count over, and Ratspeak on screen every count.
    #[test]
    fn messages_count_in_their_alert_until_the_person_sees_them() {
        use NotificationPreview::{NameAndMessage, NameOnly, Neither};
        let counts = MessageCounts::default();
        let alice = message("one", false);
        let mut bob = message("two", false);
        if let Attention::Message { source, name, .. } = &mut bob {
            *source = "cd".repeat(16);
            *name = "Bob".into();
        }
        let first = compose_counted(&alice, Neither, &counts);
        let second = compose_counted(&alice, Neither, &counts);
        assert_eq!(
            (first.id, second.id),
            (messages_id(), messages_id()),
            "one alert, never stacked"
        );
        assert_eq!(second.body, "2 new messages received.");
        assert_eq!(second.route, format!("lxmf:{}", "ab".repeat(16)));
        let third = compose_counted(&bob, Neither, &counts);
        assert_eq!(
            (
                third.title.as_str(),
                third.body.as_str(),
                third.route.as_str()
            ),
            (PRODUCT_NAME, "3 new messages received.", MESSAGES_ROUTE),
            "two conversations: the list, and no name"
        );
        assert!(counts.counts(messages_id()));
        counts.seen(messages_id());
        assert_eq!(
            compose_counted(&bob, Neither, &counts).body,
            "New message received.",
            "after a tap or swipe"
        );
        counts.clear();
        assert_eq!(
            compose_counted(&alice, Neither, &counts).body,
            "New message received.",
            "after Ratspeak showed"
        );

        let counts = MessageCounts::default();
        let a1 = compose_counted(&alice, NameOnly, &counts);
        let b1 = compose_counted(&bob, NameOnly, &counts);
        let a2 = compose_counted(&alice, NameOnly, &counts);
        assert_eq!(a1.id, a2.id);
        assert_ne!(a1.id, b1.id, "one per conversation");
        assert_eq!(
            (a2.title.as_str(), a2.body.as_str()),
            ("Message from Alice.", "2 new messages received.")
        );
        assert_eq!(
            (b1.title.as_str(), b1.body.as_str()),
            ("Message from Bob.", "New message received.")
        );
        counts.seen(a1.id);
        assert_eq!(
            compose_counted(&alice, NameOnly, &counts).body,
            "New message received."
        );
        assert_eq!(
            compose_counted(&bob, NameOnly, &counts).body,
            "2 new messages received.",
            "only the seen one starts over"
        );

        let counts = MessageCounts::default();
        let n1 = compose_counted(&alice, NameAndMessage, &counts);
        let n2 = compose_counted(&alice, NameAndMessage, &counts);
        assert_eq!((n1.id, n2.body.as_str()), (n2.id, "one"));
        assert!(!counts.counts(n1.id), "the text needs no count");
        assert_eq!(messages_received(1), "New message received.");
        assert_eq!(messages_received(12), "12 new messages received.");
    }
}
