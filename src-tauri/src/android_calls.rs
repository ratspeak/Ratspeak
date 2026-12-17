//! Android: what the call's own notification and Core-Telecom do to the
//! call. `RatspeakCallService`'s Hang up, and
//! Telecom ending, answering or muting the call (a watch, a car, the system's
//! mute, a phone call taken over it), run the host's commands from this
//! window's process; Telecom's route changes reach the page.
//!
//! The host's call is followed here too, as iOS follows it for CallKit: a
//! phone never ends a call for its window, so the process
//! outlives a swiped window while the host has a call (ringing, dialing or
//! live), and when that call ends with no page to say so, or the host goes
//! with it, `RatspeakCallService` lets Telecom's call and its notification go.

use ratspeak_ipc_client::api::voice::{CallEvent, CallUpdate};

/// `RatspeakCallService`'s actions.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Action {
    HangUp,
    Answer,
    Mute(bool),
}

impl Action {
    pub(crate) fn from_code(code: i32) -> Option<Self> {
        match code {
            0 => Some(Self::HangUp),
            1 => Some(Self::Answer),
            2 => Some(Self::Mute(true)),
            3 => Some(Self::Mute(false)),
            _ => None,
        }
    }

    /// The host's command: Hang up ends the call or declines it while it rings; Answer answers `link`;
    /// Mute sets the host's mute, which the page then shows and Telecom's call silence follows.
    pub(crate) fn command(self, link: &str) -> Option<(&'static str, serde_json::Value)> {
        use serde_json::json;
        match self {
            Self::HangUp => Some(("voice_hangup", json!({}))),
            Self::Answer if is_link(link) => {
                Some(("voice_answer", json!({ "args": { "link_id": link } })))
            }
            Self::Answer => None,
            Self::Mute(muted) => Some((
                "voice_set_microphone_muted",
                json!({ "args": { "muted": muted } }),
            )),
        }
    }
}

fn is_link(value: &str) -> bool {
    value.len() == 32
        && value
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

/// An outgoing call before the host gives it a link.
const PENDING: &str = "";

/// What `RatspeakCallService` hears of the host's call.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Change {
    /// The host has a call for this window: ringing, dialing or live.
    Started,
    /// It ended (`link` empty when it never had one, or the host has none at
    /// all); `lost` when the host went with it.
    Ended { link: String, lost: bool },
}

/// The host's one call, followed from its events and snapshots.
#[derive(Debug, Default)]
pub(crate) struct Follower {
    call: Option<String>,
}

impl Follower {
    pub(crate) fn active(&self) -> bool {
        self.call.is_some()
    }

    fn start(&mut self, link: &str) -> Vec<Change> {
        let started = self.call.is_none();
        self.call = Some(link.into());
        if started {
            vec![Change::Started]
        } else {
            Vec::new()
        }
    }

    fn end(&mut self, link: Option<&str>, lost: bool) -> Vec<Change> {
        match self.call.take() {
            Some(key) => vec![Change::Ended {
                link: link.map_or(key, str::to_owned),
                lost,
            }],
            None => Vec::new(),
        }
    }

    fn known(&self, link: &str) -> bool {
        self.call
            .as_deref()
            .is_some_and(|key| key == link || key == PENDING)
    }

    /// The host's call events.
    pub(crate) fn update(&mut self, update: &CallUpdate) -> Vec<Change> {
        match update {
            CallUpdate::Snapshot(snapshot) => match &snapshot.active_call {
                None => self.end(Some(PENDING), false),
                // A ringing call that stopped ringing unanswered: the caller went.
                Some(active)
                    if active.role == "incoming"
                        && matches!(active.status.as_str(), "busy" | "rejected") =>
                {
                    if self.known(&active.link_id) {
                        self.end(Some(&active.link_id), false)
                    } else {
                        Vec::new()
                    }
                }
                Some(active) if self.call.is_some() && !self.known(&active.link_id) => {
                    let mut changes = self.end(None, false);
                    changes.extend(self.start(&active.link_id));
                    changes
                }
                Some(active) => self.start(&active.link_id),
            },
            CallUpdate::Event(CallEvent::Incoming(incoming)) if self.call.is_none() => {
                self.start(&incoming.link_id)
            }
            CallUpdate::Event(CallEvent::OutgoingPending { .. }) if self.call.is_none() => {
                self.start(PENDING)
            }
            CallUpdate::Event(CallEvent::Outgoing { link_id, .. })
                if self.call.is_none() || self.known(link_id) =>
            {
                self.start(link_id)
            }
            CallUpdate::Event(CallEvent::OutgoingFailed { .. })
                if self.call.as_deref() == Some(PENDING) =>
            {
                self.end(None, false)
            }
            CallUpdate::Event(CallEvent::Terminated { link_id, .. }) if self.known(link_id) => {
                self.end(Some(link_id), false)
            }
            CallUpdate::Event(CallEvent::Service { running: false, .. }) => {
                self.end(Some(PENDING), false)
            }
            CallUpdate::Event(_) => Vec::new(),
        }
    }

    /// The link stayed away for [`LOST_GRACE`]: the host, and its call, went.
    pub(crate) fn lost(&mut self) -> Vec<Change> {
        self.end(Some(PENDING), true)
    }
}

/// How long a call outlives the link before it is taken as gone with the host
/// (cleared within 5 s); a live host is back
/// within its first retry.
pub(crate) const LOST_GRACE: std::time::Duration = std::time::Duration::from_secs(2);

#[cfg(target_os = "android")]
pub(crate) use glue::*;

#[cfg(target_os = "android")]
mod glue {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{Mutex, MutexGuard, OnceLock};

    use jni::objects::{JClass, JObject, JString, JValue};
    use jni::sys::jint;
    use jni::JNIEnv;
    use ratspeak_ipc_client::api::voice::{CallEvent, CallUpdate};
    use ratspeak_ipc_client::api::{events, Event};
    use ratspeak_ipc_client::{CallReply, LinkHold};
    use ratspeak_shell::Shell;
    use tauri::{AppHandle, Emitter, Manager};

    use super::{Action, Change, Follower, LOST_GRACE};

    /// The page reads the call's outputs again when Telecom's route or endpoints change.
    const ROUTE_EVENT: &str = "call_audio_route_changed";
    const CALL_SERVICE: &str = "org/ratspeak/android/RatspeakCallService";

    static APP: OnceLock<AppHandle> = OnceLock::new();

    struct Followed {
        follower: Follower,
        /// The link stays connected while the host has a call, so its end is heard.
        hold: Option<LinkHold>,
    }

    static FOLLOWED: Mutex<Followed> = Mutex::new(Followed {
        follower: Follower { call: None },
        hold: None,
    });
    /// Each attach or loss of the link; a loss's wait ends the call only if none came after it.
    static LINK_CHANGES: AtomicU64 = AtomicU64::new(0);

    fn followed() -> MutexGuard<'static, Followed> {
        FOLLOWED.lock().unwrap_or_else(|error| error.into_inner())
    }

    pub(crate) fn install(app: &AppHandle) {
        let _ = APP.set(app.clone());
        ratspeak_shell::observe(app, |app, event| {
            if let Some(Ok(update)) =
                ratspeak_ipc_client::event_payload::<events::VoiceCallUpdate>(event)
            {
                follow(app, |follower| follower.update(&update));
            }
        });
        let Some(shell) = app.try_state::<Shell>() else {
            return;
        };
        let mut states = shell.link.subscribe_state();
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let mut attached = states.borrow_and_update().is_attached();
            loop {
                if states.changed().await.is_err() {
                    break;
                }
                let now = states.borrow_and_update().is_attached();
                if now == attached {
                    continue;
                }
                attached = now;
                let change = LINK_CHANGES.fetch_add(1, Ordering::SeqCst) + 1;
                let app = app.clone();
                if now {
                    // Events missed while away may have ended the call: the host's snapshot says.
                    tauri::async_runtime::spawn(async move {
                        if let Some(update) = host_snapshot(&app).await {
                            follow(&app, |follower| follower.update(&update));
                        }
                    });
                } else if followed().follower.active() {
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(LOST_GRACE).await;
                        if LINK_CHANGES.load(Ordering::SeqCst) == change {
                            follow(&app, Follower::lost);
                        }
                    });
                }
            }
        });
    }

    /// The host's call now; a host with no call service has none.
    async fn host_snapshot(app: &AppHandle) -> Option<CallUpdate> {
        let shell = app.try_state::<Shell>()?;
        match shell
            .link
            .call("voice_status", serde_json::Value::Null)
            .await
        {
            Ok(CallReply::Json(status)) => Some(
                serde_json::from_value::<CallUpdate>(status["snapshot"].clone()).unwrap_or(
                    CallUpdate::Event(CallEvent::Service {
                        enabled: false,
                        running: false,
                    }),
                ),
            ),
            _ => None,
        }
    }

    fn follow(app: &AppHandle, step: impl FnOnce(&mut Follower) -> Vec<Change>) {
        let changes = {
            let mut followed = followed();
            let changes = step(&mut followed.follower);
            if followed.follower.active() {
                if followed.hold.is_none() {
                    followed.hold = app.try_state::<Shell>().map(|shell| shell.link.hold());
                }
            } else {
                followed.hold = None;
            }
            changes
        };
        for change in changes {
            tell(app, change);
        }
    }

    fn tell(app: &AppHandle, change: Change) {
        match change {
            Change::Started => {
                let _ = crate::android_native::with_android_class(CALL_SERVICE, |env, class| {
                    env.call_static_method(class, "hostCallStarted", "()V", &[])?
                        .v()
                });
            }
            Change::Ended { link, lost } => {
                if lost {
                    // The page heard nothing from a host that went: its call screen ends here.
                    let ended = CallUpdate::Event(CallEvent::Terminated {
                        link_id: link.clone(),
                        reason: None,
                    });
                    let _ = app.emit(events::VoiceCallUpdate::NAME, ended);
                }
                let _ = crate::android_native::with_android_class(CALL_SERVICE, |env, class| {
                    let link = env.new_string(&link)?;
                    env.call_static_method(
                        class,
                        "hostCallEnded",
                        "(Ljava/lang/String;Z)V",
                        &[
                            JValue::Object(JObject::from(link)),
                            JValue::Bool(u8::from(lost)),
                        ],
                    )?
                    .v()
                });
            }
        }
    }

    #[unsafe(no_mangle)]
    extern "system" fn Java_org_ratspeak_android_RatspeakCallService_nativeCallAction(
        env: JNIEnv,
        _class: JClass,
        action: jint,
        link: JString,
    ) {
        let link: String = env.get_string(link).map(Into::into).unwrap_or_default();
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
        }
        let (Some(app), Some(action)) = (APP.get(), Action::from_code(action)) else {
            return;
        };
        let Some((name, payload)) = action.command(&link) else {
            return;
        };
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let Some(shell) = app.try_state::<Shell>() else {
                return;
            };
            if let Err(error) = shell.link.call(name, payload).await {
                tracing::warn!(reason = "call_action_failed", code = %error.code, call = name, "the call notification's action failed");
            }
        });
    }

    #[unsafe(no_mangle)]
    extern "system" fn Java_org_ratspeak_android_RatspeakCallService_nativeRouteChanged(
        _env: JNIEnv,
        _class: JClass,
    ) {
        if let Some(app) = APP.get() {
            let _ = app.emit(ROUTE_EVENT, ());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ratspeak_ipc_client::api::voice::{ActiveCall, CallSnapshot, IncomingCall};

    const LINK: &str = "00112233445566778899aabbccddeeff";
    const OTHER: &str = "ffeeddccbbaa99887766554433221100";
    const PEER: &str = "abababababababababababababababab";

    fn snapshot(link: &str, role: &str, status: &str) -> CallUpdate {
        CallUpdate::Snapshot(CallSnapshot {
            external_busy: false,
            pending_link_count: 0,
            audio: None,
            active_call: Some(ActiveCall {
                link_id: link.into(),
                remote_identity: PEER.into(),
                remote_lxmf_destination: PEER.into(),
                role: role.into(),
                status: status.into(),
                profile: None,
                push_to_talk: false,
                ptt_input_serial: 0,
                answered: status == "established",
                remote_name: None,
            }),
        })
    }

    fn idle() -> CallUpdate {
        CallUpdate::Snapshot(CallSnapshot {
            external_busy: false,
            pending_link_count: 0,
            audio: None,
            active_call: None,
        })
    }

    fn ended(link: &str, lost: bool) -> Vec<Change> {
        vec![Change::Ended {
            link: link.into(),
            lost,
        }]
    }

    fn incoming(link: &str) -> CallUpdate {
        CallUpdate::Event(CallEvent::Incoming(IncomingCall {
            link_id: link.into(),
            remote_identity: PEER.into(),
            remote_lxmf_destination: PEER.into(),
            remote_name: None,
        }))
    }

    fn terminated(link: &str) -> CallUpdate {
        CallUpdate::Event(CallEvent::Terminated {
            link_id: link.into(),
            reason: None,
        })
    }

    // The host's call, from its ring or dial, keeps the window's process, and its
    // end, with no page left to say so, ends Telecom's call here.
    #[test]
    fn a_ringing_call_is_followed_from_its_ring_to_its_end() {
        let mut calls = Follower::default();
        assert_eq!(calls.update(&incoming(LINK)), vec![Change::Started]);
        assert!(calls.active());
        assert!(calls.update(&incoming(LINK)).is_empty(), "told once");
        assert!(
            calls
                .update(&snapshot(LINK, "incoming", "established"))
                .is_empty(),
            "answered, still the same call"
        );
        assert!(
            calls.update(&terminated(OTHER)).is_empty(),
            "another call's end"
        );
        assert_eq!(calls.update(&terminated(LINK)), ended(LINK, false));
        assert!(!calls.active());
        assert!(calls.update(&terminated(LINK)).is_empty(), "ended once");
    }

    #[test]
    fn an_outgoing_call_is_followed_from_its_dial_before_it_has_a_link() {
        let pending = || {
            CallUpdate::Event(CallEvent::OutgoingPending {
                remote_identity: PEER.into(),
                remote_lxmf_destination: PEER.into(),
            })
        };
        let mut calls = Follower::default();
        assert_eq!(calls.update(&pending()), vec![Change::Started]);
        let failed = CallUpdate::Event(CallEvent::OutgoingFailed {
            remote_identity: PEER.into(),
            remote_lxmf_destination: PEER.into(),
            message: "unreachable".into(),
        });
        assert_eq!(calls.update(&failed), ended("", false), "never linked");

        let mut calls = Follower::default();
        calls.update(&pending());
        let outgoing = CallUpdate::Event(CallEvent::Outgoing {
            link_id: LINK.into(),
            remote_identity: PEER.into(),
            remote_lxmf_destination: PEER.into(),
        });
        assert!(
            calls.update(&outgoing).is_empty(),
            "the same call takes its link"
        );
        assert!(
            calls.update(&failed).is_empty(),
            "a linked call ends with its link"
        );
        assert_eq!(calls.update(&terminated(LINK)), ended(LINK, false));

        let mut calls = Follower::default();
        calls.update(&pending());
        assert_eq!(
            calls.update(&terminated(LINK)),
            ended(LINK, false),
            "an end for the dial whose link went unseen"
        );
    }

    #[test]
    fn the_hosts_snapshot_starts_ends_or_replaces_the_call() {
        let mut calls = Follower::default();
        assert!(calls.update(&idle()).is_empty());
        assert_eq!(
            calls.update(&snapshot(LINK, "outgoing", "calling")),
            vec![Change::Started]
        );
        assert_eq!(calls.update(&idle()), ended("", false), "the host has none");

        calls.update(&snapshot(LINK, "incoming", "ringing"));
        assert_eq!(
            calls.update(&snapshot(LINK, "incoming", "rejected")),
            ended(LINK, false),
            "the caller went"
        );
        assert!(calls
            .update(&snapshot(OTHER, "incoming", "busy"))
            .is_empty());

        calls.update(&snapshot(LINK, "outgoing", "established"));
        assert_eq!(
            calls.update(&snapshot(OTHER, "incoming", "ringing")),
            vec![
                Change::Ended {
                    link: LINK.into(),
                    lost: false
                },
                Change::Started
            ]
        );
        let stopped = CallUpdate::Event(CallEvent::Service {
            enabled: true,
            running: false,
        });
        assert_eq!(calls.update(&stopped), ended("", false));
    }

    #[test]
    fn a_host_that_goes_with_its_call_ends_it_here() {
        let mut calls = Follower::default();
        assert!(calls.lost().is_empty(), "no call, nothing to end");
        calls.update(&snapshot(LINK, "incoming", "established"));
        assert_eq!(calls.lost(), ended("", true));
        assert!(!calls.active());
        assert!(
            LOST_GRACE <= std::time::Duration::from_secs(3),
            "a lost host's call clears within 5 s"
        );
    }

    #[test]
    fn the_call_notification_and_telecom_run_the_hosts_commands() {
        use serde_json::json;
        let link = "7d1e0c55aa20447f9c3b81e6d2f04a19";
        assert_eq!(Action::from_code(0), Some(Action::HangUp));
        assert_eq!(Action::from_code(1), Some(Action::Answer));
        assert_eq!(Action::from_code(2), Some(Action::Mute(true)));
        assert_eq!(Action::from_code(3), Some(Action::Mute(false)));
        assert_eq!(Action::from_code(4), None);
        assert_eq!(
            Action::Mute(true).command(""),
            Some((
                "voice_set_microphone_muted",
                json!({ "args": { "muted": true } })
            ))
        );
        assert_eq!(
            Action::Mute(false).command(link),
            Some((
                "voice_set_microphone_muted",
                json!({ "args": { "muted": false } })
            ))
        );
        assert_eq!(
            Action::HangUp.command(""),
            Some(("voice_hangup", json!({})))
        );
        assert_eq!(
            Action::Answer.command(link),
            Some(("voice_answer", json!({ "args": { "link_id": link } })))
        );
        assert_eq!(Action::Answer.command("not a link"), None);
        assert_eq!(Action::Answer.command(&link.to_uppercase()), None);
        let kotlin = include_str!(
            "../gen/android/app/src/main/java/org/ratspeak/android/RatspeakCallService.kt"
        );
        assert!(kotlin.contains("private const val HANG_UP = 0\n"));
        assert!(kotlin.contains("private const val ANSWER = 1\n"));
        assert!(kotlin.contains("private const val MUTE = 2\n"));
        assert!(kotlin.contains("private const val UNMUTE = 3\n"));
        assert!(kotlin.contains("@JvmStatic private external fun nativeRouteChanged()"));
    }
}
