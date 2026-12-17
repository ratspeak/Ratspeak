//! Ratspeak's alerts while no Ratspeak window is on screen: a
//! messenger client of the host in Ratspeak's `:alerts` process, which
//! Ratspeak Core's service binds (`RatspeakAlertService`) while its host
//! serves. It posts only while no Ratspeak window is on screen, as the host's
//! `messenger_visible` says, and withdraws its alerts when the identity
//! switches or locks. A ringing call rings here until it is answered,
//! declined or ends, whether or not a window shows it: its call notification shows only while no window does, so
//! leaving the window posts it and a window that shows it takes the
//! notification away while the ring goes on. Its Decline rejects the call
//! here, and the phone's other calls make the line busy.

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use ratspeak_ipc::events::{MESSENGER_VISIBLE_EVENT, MessengerVisible};
use ratspeak_ipc_client::api::attention::Attention;
use ratspeak_ipc_client::api::events;
use ratspeak_ipc_client::api::settings::{GetNotificationSettings, NotificationPreview};
use ratspeak_ipc_client::api::voice::{
    ActiveCall, GetCallHistory, GetVoiceStatus, RejectCall, SetExternalBusy,
};
use ratspeak_ipc_client::{CallReply, ClientKind, Endpoint, EventEnvelope, HostLink, LinkEvent};
use ratspeak_messenger::alerts::{
    Alert, AlertKind, AlertSession, HIDE_CALLERS, MessageCounts, RingEnded, Ringing,
    compose_counted, ends_alert_session, hiding_caller, missed_call, missed_in, should_post,
    shown_caller, silenced,
};
use tokio::sync::watch;

#[cfg(target_os = "android")]
mod android;

#[cfg(target_os = "android")]
#[global_allocator]
static ALLOCATOR: ratspeak_common::alloc::ZeroizingAllocator =
    ratspeak_common::alloc::ZeroizingAllocator(std::alloc::System);

/// Where alerts go: Android's notification manager, or a test's record.
pub trait Poster: Send + Sync + 'static {
    fn post(&self, payload: String);
    /// The alert is over; for the ringing call, its ring and its notification.
    fn withdraw(&self, id: i32);
    fn withdraw_all(&self);
    /// The ringing call rings with no notification: a window shows it.
    fn ring(&self, id: i32);
    /// The ringing call's notification goes while its ring goes on.
    fn hide(&self, id: i32);
}

/// Hide callers as an earlier Ratspeak kept it, in the window's
/// `preferences.json` in the package's data directory (Tauri's `app_data_dir`
/// there): honoured until the window moves it to the host, which keeps it now.
pub fn legacy_hide_callers(data_dir: Option<&std::path::Path>) -> bool {
    data_dir
        .and_then(|dir| std::fs::read(dir.join("preferences.json")).ok())
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .is_some_and(|preferences| preferences[HIDE_CALLERS].as_bool() == Some(true))
}

/// Why an alert was not posted, for the diagnostic log; never what it says.
fn skipped(reason: &'static str, kind: AlertKind) {
    tracing::info!(reason, kind = ?kind, "alert skipped");
}

/// The notification Kotlin's `RatspeakNotifications.show` takes. The messages
/// channel keeps Ratspeak 1.x's id, so a user's settings survive the upgrade; a
/// missed call has its own channel, and a ringing call its own payload
/// ([`ring_payload`]). `from` is a missed call's caller, for Call back and
/// Message; a `counted` message alert's swipe starts its count over. Each
/// post is something new, so it sounds even where it replaces its id's alert.
pub fn payload(alert: &Alert, from: Option<&str>, counted: bool) -> String {
    let (kind, channel) = match alert.kind {
        AlertKind::Message | AlertKind::Channel | AlertKind::Game => {
            ("message", "ratspeak_messages")
        }
        AlertKind::MissedCall => ("missed", "ratspeak_missed_calls"),
        AlertKind::Call => ("message", "ratspeak_messages"),
    };
    let mut payload = serde_json::json!({
        "kind": kind,
        "title": alert.title.chars().take(512).collect::<String>(),
        "body": alert.body.chars().take(2048).collect::<String>(),
        "route": alert.route,
        "id": alert.id,
        "channel": channel,
        "alert": true,
    });
    if let Some(from) = from.filter(|_| alert.kind == AlertKind::MissedCall) {
        payload["from"] = from.into();
    }
    if counted {
        payload["counted"] = true.into();
    }
    payload.to_string()
}

/// The call notification Kotlin's `RatspeakCallNotifications.ring` takes: the
/// caller's name (none with Hide callers, where Kotlin says "Ratspeak call"
/// and draws no face) and address, for its face and its links.
pub fn ring_payload(link_id: &str, from: &str, caller: &str, id: i32) -> String {
    serde_json::json!({
        "kind": "ring",
        "id": id,
        "link_id": link_id,
        "from": from,
        "name": caller.chars().take(64).collect::<String>(),
        "route": format!("lxst:{link_id}"),
    })
    .to_string()
}

/// The attention a ringing incoming call had, from the host's snapshot of it.
pub fn ringing_attention(call: ActiveCall) -> Option<Attention> {
    (call.role == "incoming" && call.status == "ringing").then(|| {
        let name = call
            .remote_name
            .filter(|name| !name.trim().is_empty())
            .unwrap_or_else(|| call.remote_lxmf_destination.chars().take(8).collect());
        Attention::Call {
            link_id: call.link_id,
            from: call.remote_lxmf_destination,
            name,
        }
    })
}

/// A call that rings in this identity session: its notification shows while
/// no window shows the call, and only with alerts on (`notify`), as does its
/// missed call.
#[derive(Clone)]
struct Ring {
    link_id: String,
    payload: String,
    id: i32,
    route: String,
    session: u64,
    posted: bool,
    notify: bool,
}

/// Runs over `endpoint` (Android: `Endpoint::Handoff`) until `stop` turns
/// true; `ready` gets the resident, for the notification's Decline and the
/// phone's other calls.
pub async fn run(
    endpoint: Endpoint,
    app_version: &str,
    data_dir: Option<PathBuf>,
    poster: Arc<dyn Poster>,
    ready: tokio::sync::oneshot::Sender<Resident>,
    mut stop: watch::Receiver<bool>,
) {
    // Only what alerts need reaches this process; a host that predates the capability sends it all.
    let (link, mut events) = HostLink::start_declaring(
        endpoint,
        ClientKind::Messenger,
        app_version,
        vec![ratspeak_ipc_client::ALERTS_ONLY.to_owned()],
    );
    let link = Arc::new(link);
    let resident = Resident {
        link: Arc::clone(&link),
        poster,
        session: Arc::new(AlertSession::default()),
        messenger_visible: Arc::new(AtomicBool::new(false)),
        ringing: Arc::new(Ringing::default()),
        ring: Arc::new(std::sync::Mutex::new(None)),
        other_call: Arc::new(AtomicBool::new(false)),
        counts: Arc::new(MessageCounts::default()),
        data_dir: data_dir.map(Arc::new),
    };
    let _ = ready.send(resident.clone());
    loop {
        tokio::select! {
            changed = stop.changed() => if changed.is_err() || *stop.borrow() { break },
            event = events.recv() => match event {
                Some(LinkEvent::State(state)) if state.is_attached() => {
                    resident.refresh_visibility();
                    resident.attached();
                }
                Some(LinkEvent::Resync) => resident.refresh_visibility(),
                Some(LinkEvent::Event(event)) => resident.on_event(&event),
                // Never the audio device: it opens no streams here.
                Some(LinkEvent::State(_) | LinkEvent::Stream { .. }) => {}
                None => break,
            },
        }
    }
}

#[derive(Clone)]
pub struct Resident {
    link: Arc<HostLink>,
    poster: Arc<dyn Poster>,
    session: Arc<AlertSession>,
    /// Defaults to off screen: a window that died never said so.
    messenger_visible: Arc<AtomicBool>,
    ringing: Arc<Ringing>,
    ring: Arc<std::sync::Mutex<Option<Ring>>>,
    /// The phone is on a call that is not Ratspeak's.
    other_call: Arc<AtomicBool>,
    /// Messages since the person last saw them, per counted alert.
    counts: Arc<MessageCounts>,
    data_dir: Option<Arc<PathBuf>>,
}

impl Resident {
    fn ring(&self) -> std::sync::MutexGuard<'_, Option<Ring>> {
        self.ring
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// The person swiped a counted message alert away: its count starts over.
    pub fn dismissed(&self, id: i32) {
        self.counts.seen(id);
    }

    /// The window came on screen, where the person sees their messages and its
    /// call screen shows the ringing call, or went.
    fn window_seen(&self, visible: bool) {
        if visible {
            self.counts.clear();
        }
        self.follow_ring(visible);
    }

    /// One ring, here, for as long as the call rings: a window that shows the
    /// call takes only the notification away, and leaving it posts the
    /// notification again; with alerts off, it rings only while a window shows it.
    fn follow_ring(&self, visible: bool) {
        let mut ring = self.ring();
        let Some(current) = ring.as_mut() else {
            return;
        };
        if visible {
            if current.posted {
                current.posted = false;
                self.poster.hide(current.id);
            }
            if current.session == self.session.current() {
                self.poster.ring(current.id);
            }
        } else if !current.notify {
            self.poster.withdraw(current.id);
        } else if !current.posted {
            let (payload, route, session) = (
                current.payload.clone(),
                current.route.clone(),
                current.session,
            );
            let mut posted = false;
            self.session.within(session, &route, |same_session| {
                if same_session {
                    self.poster.post(payload);
                    posted = true;
                }
                same_session
            });
            current.posted = posted;
        }
    }

    /// The notification's Decline: the call is rejected while it still rings.
    pub fn decline(&self, link_id: &str) {
        if let Some(ring) = self.ring().take_if(|ring| ring.link_id == link_id) {
            self.poster.withdraw(ring.id);
        }
        let link = Arc::clone(&self.link);
        let link_id = link_id.to_owned();
        tokio::spawn(async move {
            let ringing = link.invoke(&GetVoiceStatus {}).await.is_ok_and(|status| {
                status
                    .snapshot
                    .and_then(|snapshot| snapshot.active_call)
                    .is_some_and(|call| {
                        call.link_id == link_id
                            && call.role == "incoming"
                            && call.status == "ringing"
                    })
            });
            if ringing {
                let _ = link.invoke(&RejectCall {}).await;
            }
        });
    }

    /// The phone's other calls (cellular, another app's) make the line busy.
    pub fn other_call(&self, active: bool) {
        if self.other_call.swap(active, Ordering::SeqCst) == active {
            return;
        }
        let link = Arc::clone(&self.link);
        tokio::spawn(async move {
            let _ = link.invoke(&SetExternalBusy { busy: active }).await;
        });
    }

    /// A new connection starts with the line free.
    fn attached(&self) {
        if self.other_call.load(Ordering::SeqCst) {
            let link = Arc::clone(&self.link);
            tokio::spawn(async move {
                let _ = link.invoke(&SetExternalBusy { busy: true }).await;
            });
        }
    }
    /// The snapshot after a connect or a resync, since events missed while
    /// away may have changed it.
    fn refresh_visibility(&self) {
        let resident = self.clone();
        tokio::spawn(async move {
            if let Ok(CallReply::Json(info)) = resident
                .link
                .call("host_info", serde_json::Value::Null)
                .await
                && let Some(visible) = info["messenger_visible"].as_bool()
            {
                resident.messenger_visible.store(visible, Ordering::SeqCst);
            }
            resident.resume_ring().await;
        });
    }

    fn on_event(&self, event: &EventEnvelope) {
        if event.name == MESSENGER_VISIBLE_EVENT {
            if let Ok(snapshot) = serde_json::from_value::<MessengerVisible>(event.payload.clone())
            {
                self.messenger_visible
                    .store(snapshot.visible, Ordering::SeqCst);
                self.window_seen(snapshot.visible);
            }
            return;
        }
        if ends_alert_session(&event.name) {
            self.ringing.forget();
            self.ring().take();
            self.counts.clear();
            let poster = Arc::clone(&self.poster);
            self.session.end(|| poster.withdraw_all());
            return;
        }
        if let Some(Ok(update)) =
            ratspeak_ipc_client::event_payload::<events::VoiceCallUpdate>(event)
        {
            if let Some(ended) = self.ringing.update(&update) {
                self.ring_ended(ended);
            }
            return;
        }
        let Some(Ok(attention)) = ratspeak_ipc_client::event_payload::<events::Attention>(event)
        else {
            return;
        };
        if silenced(&attention) {
            skipped("muted", AlertKind::Message);
            return;
        }
        // On screen the page shows it: no settings to fetch, nothing to count.
        if !matches!(attention, Attention::Call { .. })
            && self.messenger_visible.load(Ordering::SeqCst)
        {
            self.counts.clear();
            skipped("visible", AlertKind::Message);
            return;
        }
        let started = self.session.current();
        let resident = self.clone();
        tokio::spawn(async move {
            let Ok(settings) = resident.link.invoke(&GetNotificationSettings {}).await else {
                tracing::info!(reason = "no_settings", "alert skipped");
                return;
            };
            let visible = resident.messenger_visible.load(Ordering::SeqCst);
            let hidden = settings.hide_callers
                || legacy_hide_callers(resident.data_dir.as_deref().map(PathBuf::as_path));
            if matches!(attention, Attention::Call { .. }) {
                resident.start_ring(
                    &attention,
                    started,
                    settings.enabled,
                    settings.preview,
                    hidden,
                );
                return;
            }
            if visible {
                // Seen on screen: the page shows it, and nothing is counted.
                resident.counts.clear();
                skipped("visible", AlertKind::Message);
                return;
            }
            let alert = hiding_caller(
                compose_counted(&attention, settings.preview, &resident.counts),
                hidden,
            );
            resident
                .session
                .within(started, &alert.route, |same_session| {
                    let post = should_post(settings.enabled, visible, same_session);
                    if post {
                        let counted = resident.counts.counts(alert.id);
                        resident.poster.post(payload(&alert, None, counted));
                    } else {
                        skipped(skip_reason(settings.enabled, same_session), alert.kind);
                    }
                    post
                });
        });
    }

    /// A call rings while it rings, on screen or not; its notification follows the window.
    fn start_ring(
        &self,
        attention: &Attention,
        started: u64,
        notify: bool,
        preview: NotificationPreview,
        hidden: bool,
    ) {
        let Attention::Call { link_id, from, .. } = attention else {
            return;
        };
        let alert = hiding_caller(compose_counted(attention, preview, &self.counts), hidden);
        let caller = shown_caller(attention, hidden);
        let ring = Ring {
            link_id: link_id.clone(),
            payload: ring_payload(link_id, from, caller, alert.id),
            id: alert.id,
            route: alert.route.clone(),
            session: started,
            posted: false,
            notify,
        };
        let mut rang = false;
        self.session.within(started, &alert.route, |same_session| {
            if same_session {
                self.ringing.rang(link_id, from, caller, alert.id);
                rang = true;
            }
            same_session
        });
        if rang {
            let mut current = self.ring();
            if current
                .as_ref()
                .is_some_and(|ring| ring.link_id == *link_id)
            {
                return;
            }
            *current = Some(ring);
            drop(current);
            self.follow_ring(self.messenger_visible.load(Ordering::SeqCst));
        }
    }

    /// A call already ringing when this client attached rings again: `:alerts` restarts when the
    /// window's task is swiped away with no call service running, as Android ends every process of
    /// a task it removes, and the call's attention came before.
    async fn resume_ring(&self) {
        if self.ring().is_some() {
            return;
        }
        let started = self.session.current();
        let Some(attention) = self
            .link
            .invoke(&GetVoiceStatus {})
            .await
            .ok()
            .and_then(|status| status.snapshot?.active_call)
            .and_then(ringing_attention)
        else {
            return;
        };
        let Ok(settings) = self.link.invoke(&GetNotificationSettings {}).await else {
            return;
        };
        let hidden = settings.hide_callers
            || legacy_hide_callers(self.data_dir.as_deref().map(PathBuf::as_path));
        self.start_ring(
            &attention,
            started,
            settings.enabled,
            settings.preview,
            hidden,
        );
    }

    /// The ring and its notification go when ringing ends; one that rang out
    /// unanswered becomes a missed call under the caller's name, as on iPhone,
    /// unless the window shows it or alerts are off. A decline leaves none.
    fn ring_ended(&self, ended: RingEnded) {
        let notify = self.ring().take().is_none_or(|ring| ring.notify);
        let (id, link_id, from, caller) = match ended {
            RingEnded::Answered { id } => return self.poster.withdraw(id),
            RingEnded::Stopped { id, .. } if !notify => return self.poster.withdraw(id),
            RingEnded::Stopped {
                id,
                link_id,
                from,
                caller,
            } => (id, link_id, from, caller),
        };
        let started = self.session.current();
        let resident = self.clone();
        tokio::spawn(async move {
            let history = resident
                .link
                .invoke(&GetCallHistory {
                    limit: Some(1),
                    before: None,
                })
                .await;
            let visible = resident.messenger_visible.load(Ordering::SeqCst);
            if visible || !history.is_ok_and(|history| missed_in(&history, &from)) {
                return resident.poster.withdraw(id);
            }
            let missed = missed_call(&link_id, &from, &caller);
            resident
                .session
                .within(started, &missed.route, |same_session| {
                    // The ring goes first: the missed call is another kind of notification.
                    resident.poster.withdraw(id);
                    if same_session {
                        resident.poster.post(payload(&missed, Some(&from), false));
                    }
                    same_session
                });
        });
    }
}

/// Why [`should_post`] said no.
fn skip_reason(enabled: bool, same_session: bool) -> &'static str {
    if !enabled {
        "off"
    } else if !same_session {
        "other_session"
    } else {
        "visible"
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_skipped_alert_says_why() {
        assert_eq!(super::skip_reason(false, true), "off");
        assert_eq!(super::skip_reason(false, false), "off");
        assert_eq!(super::skip_reason(true, false), "other_session");
        assert_eq!(super::skip_reason(true, true), "visible");
    }

    use super::*;
    use ratspeak_ipc_client::api::Event;
    use ratspeak_ipc_client::api::attention::Attention;
    use ratspeak_messenger::alerts::compose;

    #[derive(Default)]
    struct Record(
        std::sync::Mutex<(Vec<String>, usize)>,
        std::sync::Mutex<Vec<i32>>,
        /// The ring's own calls: `ring:<id>` and `hide:<id>`.
        std::sync::Mutex<Vec<String>>,
    );

    impl Poster for Record {
        fn post(&self, payload: String) {
            self.0.lock().unwrap().0.push(payload);
        }
        fn withdraw(&self, id: i32) {
            self.1.lock().unwrap().push(id);
        }
        fn withdraw_all(&self) {
            self.0.lock().unwrap().1 += 1;
        }
        fn ring(&self, id: i32) {
            self.2.lock().unwrap().push(format!("ring:{id}"));
        }
        fn hide(&self, id: i32) {
            self.2.lock().unwrap().push(format!("hide:{id}"));
        }
    }

    fn resident(record: &Arc<Record>) -> Resident {
        let root = std::env::temp_dir().join(format!("ratspeak-alerts-{}", std::process::id()));
        let (link, _events) = HostLink::start(
            Endpoint::for_data_root(&root),
            ClientKind::Messenger,
            "test",
        );
        Resident {
            link: Arc::new(link),
            poster: Arc::clone(record) as Arc<dyn Poster>,
            session: Arc::new(AlertSession::default()),
            messenger_visible: Arc::new(AtomicBool::new(false)),
            ringing: Arc::new(Ringing::default()),
            ring: Arc::new(std::sync::Mutex::new(None)),
            other_call: Arc::new(AtomicBool::new(false)),
            counts: Arc::new(MessageCounts::default()),
            data_dir: None,
        }
    }

    fn envelope(name: &str, payload: serde_json::Value) -> EventEnvelope {
        EventEnvelope {
            epoch: "e".into(),
            seq: 1,
            igen: 1,
            rgen: 1,
            name: name.into(),
            payload,
        }
    }

    #[tokio::test]
    async fn the_host_says_when_a_ratspeak_window_is_seen_and_a_switch_withdraws() {
        let record = Arc::new(Record::default());
        let resident = resident(&record);
        resident.on_event(&envelope(
            MESSENGER_VISIBLE_EVENT,
            serde_json::json!({ "visible": true }),
        ));
        assert!(resident.messenger_visible.load(Ordering::SeqCst));
        resident.on_event(&envelope(
            MESSENGER_VISIBLE_EVENT,
            serde_json::json!({ "visible": false }),
        ));
        assert!(!resident.messenger_visible.load(Ordering::SeqCst));
        let before = resident.session.current();
        resident.on_event(&envelope(
            events::IdentitySwitching::NAME,
            serde_json::json!({}),
        ));
        resident.on_event(&envelope(
            events::HardwareLocked::NAME,
            serde_json::json!({}),
        ));
        assert_eq!(
            record.0.lock().unwrap().1,
            2,
            "a switch and a lock each withdraw"
        );
        assert_eq!(
            resident.session.current(),
            before + 2,
            "and end the session"
        );
        assert!(record.0.lock().unwrap().0.is_empty());
    }

    // A swipe of the window's task while a call rings ends `:alerts` with it; its restart rings again.
    #[test]
    fn a_call_still_ringing_on_attach_rings_as_its_attention_did() {
        let call = |role: &str, status: &str, name: Option<&str>| ActiveCall {
            link_id: "77".repeat(16),
            remote_identity: "aa".repeat(16),
            remote_lxmf_destination: "ff".repeat(16),
            role: role.into(),
            status: status.into(),
            profile: None,
            push_to_talk: false,
            ptt_input_serial: 0,
            answered: false,
            remote_name: name.map(str::to_owned),
        };
        assert_eq!(
            ringing_attention(call("incoming", "ringing", Some("Alice"))),
            Some(Attention::Call {
                link_id: "77".repeat(16),
                from: "ff".repeat(16),
                name: "Alice".into(),
            })
        );
        assert_eq!(
            ringing_attention(call("incoming", "ringing", Some(" "))),
            Some(Attention::Call {
                link_id: "77".repeat(16),
                from: "ff".repeat(16),
                name: "ffffffff".into(),
            })
        );
        assert_eq!(
            ringing_attention(call("incoming", "established", None)),
            None
        );
        assert_eq!(ringing_attention(call("outgoing", "ringing", None)), None);
    }

    #[test]
    fn an_earlier_versions_hide_callers_is_read_from_the_windows_preferences() {
        let dir =
            std::env::temp_dir().join(format!("ratspeak-alerts-prefs-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!legacy_hide_callers(None));
        assert!(!legacy_hide_callers(Some(&dir)), "no file");
        std::fs::write(dir.join("preferences.json"), br#"{"hide_callers":false}"#).unwrap();
        assert!(!legacy_hide_callers(Some(&dir)));
        std::fs::write(
            dir.join("preferences.json"),
            br#"{"tray_icon":true,"hide_callers":true}"#,
        )
        .unwrap();
        assert!(legacy_hide_callers(Some(&dir)));
        std::fs::write(dir.join("preferences.json"), b"{").unwrap();
        assert!(!legacy_hide_callers(Some(&dir)));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_missed_call_goes_on_its_own_channel_under_the_callers_name() {
        let from = "ab".repeat(16);
        let missed: serde_json::Value = serde_json::from_str(&payload(
            &missed_call(&"77".repeat(16), &from, "Jo Lindqvist"),
            Some(&from),
            false,
        ))
        .unwrap();
        assert_eq!(missed["kind"], "missed");
        assert_eq!(missed["channel"], "ratspeak_missed_calls");
        assert_eq!(missed["title"], "Jo Lindqvist");
        assert_eq!(missed["body"], "Missed call");
        assert_eq!(missed["from"], from, "for Call back and Message");
        assert_eq!(missed["route"], format!("missed:{from}"));
        let hidden: serde_json::Value = serde_json::from_str(&payload(
            &missed_call(&"77".repeat(16), &from, ""),
            Some(&from),
            false,
        ))
        .unwrap();
        assert_eq!(hidden["title"], "Ratspeak", "Hide callers names no one");
        let ring = compose(
            &Attention::Call {
                link_id: "77".repeat(16),
                from: "ab".repeat(16),
                name: "Alice".into(),
            },
            NotificationPreview::NameAndMessage,
        );
        assert_eq!(missed["id"], ring.id);
    }

    #[test]
    fn a_payload_keeps_productions_channels_and_its_route() {
        let call = compose(
            &Attention::Call {
                link_id: "77".repeat(16),
                from: "ab".repeat(16),
                name: "Alice".into(),
            },
            NotificationPreview::NameAndMessage,
        );
        assert_eq!(call.route, format!("lxst:{}", "77".repeat(16)));
        let ring: serde_json::Value = serde_json::from_str(&ring_payload(
            &"77".repeat(16),
            &"ab".repeat(16),
            "Alice",
            call.id,
        ))
        .unwrap();
        assert_eq!(ring["kind"], "ring");
        assert_eq!(ring["link_id"], "77".repeat(16));
        assert_eq!(ring["from"], "ab".repeat(16));
        assert_eq!(ring["name"], "Alice");
        assert_eq!(ring["route"], format!("lxst:{}", "77".repeat(16)));
        assert_eq!(ring["id"], call.id);
        let long: serde_json::Value =
            serde_json::from_str(&ring_payload("77", "ab", &"x".repeat(80), 1)).unwrap();
        assert_eq!(long["name"].as_str().unwrap().chars().count(), 64);
        let message = compose(
            &Attention::Message {
                source: "ab".repeat(16),
                name: "Bob".into(),
                text: "x".repeat(5000),
                attachment: false,
                renderer: None,
                conversation: None,
                thread: String::new(),
                muted: false,
            },
            NotificationPreview::NameAndMessage,
        );
        let message: serde_json::Value =
            serde_json::from_str(&payload(&message, None, false)).unwrap();
        assert_eq!(message["kind"], "message");
        assert!(message.get("from").is_none());
        assert_eq!(message["channel"], "ratspeak_messages");
        assert!(message["body"].as_str().unwrap().chars().count() <= 2048);
        assert!(message["id"].is_i64());
    }

    // A ringing call rings here whether or not a window shows it; its notification shows only while
    // none does: leaving the window posts it, a window that shows it hides only the notification, and a
    // switch forgets it. With alerts off it rings only while a window shows it, and leaves no missed call.
    #[tokio::test]
    async fn a_ringing_call_rings_on_and_its_notification_follows_the_window() {
        let record = Arc::new(Record::default());
        let resident = resident(&record);
        let ring = |posted| Ring {
            link_id: "77".repeat(16),
            payload: ring_payload(&"77".repeat(16), &"ab".repeat(16), "Alice", 42),
            id: 42,
            route: format!("lxst:{}", "77".repeat(16)),
            session: resident.session.current(),
            posted,
            notify: true,
        };
        let sounds = || record.2.lock().unwrap().clone();
        // Rang while the window was on screen: it rings, with no notification until the window goes.
        *resident.ring() = Some(ring(false));
        resident.on_event(&envelope(
            MESSENGER_VISIBLE_EVENT,
            serde_json::json!({ "visible": true }),
        ));
        assert!(record.0.lock().unwrap().0.is_empty());
        assert_eq!(sounds(), ["ring:42"]);
        resident.on_event(&envelope(
            MESSENGER_VISIBLE_EVENT,
            serde_json::json!({ "visible": false }),
        ));
        let posted = record.0.lock().unwrap().0.clone();
        assert_eq!(posted.len(), 1, "leaving the window posts it");
        assert!(posted[0].contains("\"kind\":\"ring\""));
        assert!(resident.ring().as_ref().unwrap().posted);
        resident.on_event(&envelope(
            MESSENGER_VISIBLE_EVENT,
            serde_json::json!({ "visible": false }),
        ));
        assert_eq!(record.0.lock().unwrap().0.len(), 1, "once");
        // The window shows it: the notification goes, the ring goes on.
        resident.on_event(&envelope(
            MESSENGER_VISIBLE_EVENT,
            serde_json::json!({ "visible": true }),
        ));
        assert!(record.1.lock().unwrap().is_empty(), "never withdrawn");
        assert_eq!(sounds(), ["ring:42", "hide:42", "ring:42"]);
        assert!(!resident.ring().as_ref().unwrap().posted);
        // A switch forgets it.
        resident.on_event(&envelope(
            events::IdentitySwitching::NAME,
            serde_json::json!({}),
        ));
        assert!(resident.ring().is_none());
        resident.on_event(&envelope(
            MESSENGER_VISIBLE_EVENT,
            serde_json::json!({ "visible": false }),
        ));
        assert_eq!(record.0.lock().unwrap().0.len(), 1);
        // A ring from an ended session never posts or sounds.
        *resident.ring() = Some(Ring {
            session: resident.session.current() + 5,
            ..ring(false)
        });
        resident.window_seen(false);
        resident.window_seen(true);
        assert_eq!(record.0.lock().unwrap().0.len(), 1);
        assert_eq!(sounds().len(), 3);
        // Alerts off: it rings while a window shows it, goes quiet when none does, and leaves no missed call.
        *resident.ring() = Some(Ring {
            notify: false,
            ..ring(false)
        });
        resident.window_seen(true);
        assert_eq!(sounds().len(), 4);
        resident.window_seen(false);
        assert_eq!(*record.1.lock().unwrap(), vec![42]);
        assert_eq!(record.0.lock().unwrap().0.len(), 1, "no notification");
        resident.ring_ended(RingEnded::Stopped {
            id: 42,
            link_id: "77".repeat(16),
            from: "ab".repeat(16),
            caller: "Alice".into(),
        });
        assert_eq!(*record.1.lock().unwrap(), vec![42, 42]);
        assert!(resident.ring().is_none());
        assert_eq!(record.0.lock().unwrap().0.len(), 1, "no missed call");
    }

    // Decline withdraws the call notification at once; the host rejects only the call still ringing.
    #[tokio::test]
    async fn decline_withdraws_its_own_call_only() {
        let record = Arc::new(Record::default());
        let resident = resident(&record);
        *resident.ring() = Some(Ring {
            link_id: "77".repeat(16),
            payload: String::new(),
            id: 42,
            route: String::new(),
            session: 0,
            posted: true,
            notify: true,
        });
        resident.decline(&"88".repeat(16));
        assert!(
            record.1.lock().unwrap().is_empty(),
            "another call's Decline"
        );
        assert!(resident.ring().is_some());
        resident.decline(&"77".repeat(16));
        assert_eq!(*record.1.lock().unwrap(), vec![42]);
        assert!(resident.ring().is_none());
    }

    // Messages count in their alert until the person sees them: Ratspeak on screen clears every count
    // (and counts nothing), a swipe clears its alert's, and a switch clears them all.
    #[tokio::test]
    async fn messages_count_until_the_window_shows_or_the_alert_is_swiped() {
        let record = Arc::new(Record::default());
        let resident = resident(&record);
        let message = Attention::Message {
            source: "ab".repeat(16),
            name: "Bob".into(),
            text: "hi".into(),
            attachment: false,
            renderer: None,
            conversation: None,
            thread: String::new(),
            muted: false,
        };
        let neither = NotificationPreview::Neither;
        let first = compose_counted(&message, neither, &resident.counts);
        assert_eq!(
            (first.title.as_str(), first.body.as_str()),
            ("Ratspeak", "New message received.")
        );
        let posted: serde_json::Value =
            serde_json::from_str(&payload(&first, None, resident.counts.counts(first.id))).unwrap();
        assert_eq!(posted["counted"], true, "its swipe reaches the count");
        let second = compose_counted(&message, neither, &resident.counts);
        assert_eq!(second.body, "2 new messages received.");
        // The second replaces the first under one id, and still sounds.
        let reposted: serde_json::Value =
            serde_json::from_str(&payload(&second, None, true)).unwrap();
        assert_eq!(
            (reposted["id"].clone(), reposted["alert"].clone()),
            (posted["id"].clone(), true.into())
        );
        resident.dismissed(first.id);
        assert_eq!(
            compose_counted(&message, neither, &resident.counts).body,
            "New message received."
        );
        compose_counted(&message, neither, &resident.counts);
        resident.on_event(&envelope(
            MESSENGER_VISIBLE_EVENT,
            serde_json::json!({ "visible": true }),
        ));
        assert!(!resident.counts.counts(first.id), "the window shown");
        compose_counted(&message, neither, &resident.counts);
        resident.on_event(&envelope(
            events::IdentitySwitching::NAME,
            serde_json::json!({}),
        ));
        assert!(!resident.counts.counts(first.id), "a switch");
    }
}
