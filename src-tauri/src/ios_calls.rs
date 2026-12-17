//! iOS calls: the call runs in
//! the host, this window is its audio device (`ios_audio`), and CallKit holds
//! every call while Ratspeak runs, with no PushKit. The host's call events
//! drive CallKit here rather than in the page, so a call ending on a locked
//! phone still ends on screen; the system call screen's answer, end and mute
//! run the host's commands. One ringer and one screen:
//! CallKit shows its banner even over the app in front, so a call ringing
//! while Ratspeak is in front is the page's alone (`RatspeakCallKit` holds
//! it), goes to CallKit if Ratspeak goes to the background while it rings,
//! and comes back when Ratspeak returns; answered in front, it starts as
//! CallKit's (`ios_call_answer`). Behind or locked, CallKit rings it at once.
//! A link from Ratspeak Core's alert seeds the page's ringing screen
//! (`ios_call_launch`); the host's snapshot then confirms the call or ends it.
//! Every call is named as the host names its peer. While the phone is on
//! another call, the host hears the line is busy. The ringtone and route the
//! page asks for are this window's (`RatspeakRingtone.swift`), as Android's
//! shell answers them.

use ratspeak_ipc_client::api::voice::{CallEvent, CallUpdate};

/// What CallKit shows for a caller it may not name (Hide callers), or one no
/// one has named yet.
pub(crate) const UNNAMED: &str = "Ratspeak call";
/// An outgoing call before the host gives it a link.
pub(crate) const PENDING: &str = "pending";

/// Why CallKit's call ended: `CXCallEndedReason`'s order in Swift.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum End {
    Remote = 0,
    Unanswered = 1,
    Failed = 2,
}

/// What CallKit is told.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Op {
    /// `linked`: from an alert's link, answered at once with `answer`.
    Incoming {
        call: String,
        name: String,
        linked: bool,
        answer: bool,
    },
    Name {
        call: String,
        name: String,
    },
    Outgoing {
        call: String,
        name: String,
    },
    Rekey {
        from: String,
        to: String,
    },
    Connected {
        call: String,
    },
    Ended {
        call: String,
        reason: End,
    },
    Muted {
        call: String,
        muted: bool,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Call {
    key: String,
    /// What CallKit shows for it.
    name: String,
    incoming: bool,
    connected: bool,
    muted: bool,
    /// Rung from an alert's link, before the host showed it.
    from_link: bool,
}

/// The one call CallKit knows of, followed from the host's events.
#[derive(Debug, Default)]
pub(crate) struct Tracker {
    call: Option<Call>,
}

impl Tracker {
    /// The ringing or live call: its link, whether it rings here, whether it connected.
    pub(crate) fn current(&self) -> Option<(&str, bool, bool)> {
        self.call
            .as_ref()
            .map(|call| (call.key.as_str(), call.incoming, call.connected))
    }

    /// The host's attention for a call, which names the caller.
    pub(crate) fn attention(&mut self, link_id: &str, name: &str, hide_callers: bool) -> Vec<Op> {
        let name = named(Some(name), hide_callers);
        match &self.call {
            None => self.ring(link_id, name),
            Some(_) => self.rename(link_id, name),
        }
    }

    /// An alert's link for `link_id`: reported to CallKit once Ratspeak is in
    /// front (and answered with `answer`), named as the link names the caller;
    /// a call already known takes the link's name if it had none.
    pub(crate) fn link(
        &mut self,
        link_id: &str,
        name: Option<&str>,
        hide_callers: bool,
        answer: bool,
    ) -> Vec<Op> {
        let name = named(name, hide_callers);
        if self.call.is_some() {
            return self.rename(link_id, name);
        }
        let mut ops = self.ring(link_id, name);
        if let Some(Op::Incoming {
            linked,
            answer: answers,
            ..
        }) = ops.first_mut()
        {
            *linked = true;
            *answers = answer;
        }
        if let Some(call) = self.call.as_mut() {
            call.from_link = true;
        }
        ops
    }

    /// A ringing, dialled or live call known by `link_id` that gets a name it lacked, or a new one.
    fn rename(&mut self, link_id: &str, name: &str) -> Vec<Op> {
        match self.call.as_mut() {
            Some(call) if call.key == link_id && name != UNNAMED && call.name != name => {
                call.name = name.into();
                vec![Op::Name {
                    call: link_id.into(),
                    name: name.into(),
                }]
            }
            _ => Vec::new(),
        }
    }

    /// Whether `link_id` still rings from its link alone, the host not having shown it.
    pub(crate) fn unconfirmed(&self, link_id: &str) -> bool {
        self.call
            .as_ref()
            .is_some_and(|call| call.key == link_id && call.from_link)
    }

    /// A call rung from its link that the host never showed: it could not be reached.
    pub(crate) fn expire(&mut self, link_id: &str) -> Vec<Op> {
        if self.unconfirmed(link_id) {
            self.end(Some(End::Failed))
        } else {
            Vec::new()
        }
    }

    fn ring(&mut self, link_id: &str, name: &str) -> Vec<Op> {
        self.call = Some(Call {
            key: link_id.into(),
            name: name.into(),
            incoming: true,
            connected: false,
            muted: false,
            from_link: false,
        });
        vec![Op::Incoming {
            call: link_id.into(),
            name: name.into(),
            linked: false,
            answer: false,
        }]
    }

    /// CallKit's handle is generic for every call, so a dialled call shows a name, never an address.
    fn dial(&mut self, key: &str, name: &str) -> Vec<Op> {
        self.call = Some(Call {
            key: key.into(),
            name: name.into(),
            incoming: false,
            connected: false,
            muted: false,
            from_link: false,
        });
        vec![Op::Outgoing {
            call: key.into(),
            name: name.into(),
        }]
    }

    fn end(&mut self, reason: Option<End>) -> Vec<Op> {
        let Some(call) = self.call.take() else {
            return Vec::new();
        };
        let reason = reason.unwrap_or(if call.incoming && !call.connected {
            End::Unanswered
        } else {
            End::Remote
        });
        vec![Op::Ended {
            call: call.key,
            reason,
        }]
    }

    fn rekey(&mut self, link_id: &str) -> Vec<Op> {
        match self.call.as_mut() {
            Some(call) if call.key == PENDING && !call.incoming => {
                call.key = link_id.into();
                vec![Op::Rekey {
                    from: PENDING.into(),
                    to: link_id.into(),
                }]
            }
            _ => Vec::new(),
        }
    }

    /// The host's call events; `hide_callers` keeps CallKit from naming anyone.
    pub(crate) fn update(&mut self, update: &CallUpdate, hide_callers: bool) -> Vec<Op> {
        match update {
            CallUpdate::Snapshot(snapshot) => {
                let Some(active) = &snapshot.active_call else {
                    return self.end(None);
                };
                let incoming = active.role == "incoming";
                let mut ops = Vec::new();
                let known = self.call.as_ref().is_some_and(|call| {
                    call.key == active.link_id
                        || (call.key == PENDING && !incoming && !call.incoming)
                });
                let name = named(active.remote_name.as_deref(), hide_callers);
                if !known {
                    ops.extend(self.end(None));
                    ops.extend(if incoming {
                        self.ring(&active.link_id, name)
                    } else {
                        self.dial(&active.link_id, name)
                    });
                } else {
                    ops.extend(self.rekey(&active.link_id));
                    ops.extend(self.rename(&active.link_id, name));
                }
                // A ringing call that stopped ringing unanswered: the caller went.
                if incoming
                    && matches!(active.status.as_str(), "busy" | "rejected")
                    && self
                        .call
                        .as_ref()
                        .is_some_and(|call| call.key == active.link_id && !call.connected)
                {
                    ops.extend(self.end(Some(End::Remote)));
                    return ops;
                }
                if let Some(call) = self.call.as_mut() {
                    call.from_link = false;
                    if active.status == "established" && !call.connected {
                        call.connected = true;
                        ops.push(Op::Connected {
                            call: call.key.clone(),
                        });
                    }
                }
                ops
            }
            CallUpdate::Event(CallEvent::Incoming(incoming)) => {
                let name = named(incoming.remote_name.as_deref(), hide_callers);
                match self.call.as_mut() {
                    None => self.ring(&incoming.link_id, name),
                    Some(call) if call.key == incoming.link_id => {
                        call.from_link = false;
                        self.rename(&incoming.link_id, name)
                    }
                    Some(_) => Vec::new(),
                }
            }
            CallUpdate::Event(CallEvent::OutgoingPending { .. }) if self.call.is_none() => {
                self.dial(PENDING, UNNAMED)
            }
            CallUpdate::Event(CallEvent::Outgoing { link_id, .. }) => match &self.call {
                None => self.dial(link_id, UNNAMED),
                Some(_) => self.rekey(link_id),
            },
            CallUpdate::Event(CallEvent::OutgoingFailed { .. })
                if self
                    .call
                    .as_ref()
                    .is_some_and(|call| !call.incoming && !call.connected) =>
            {
                self.end(Some(End::Failed))
            }
            CallUpdate::Event(CallEvent::Terminated { link_id, .. })
                if self.call.as_ref().is_some_and(|call| call.key == *link_id) =>
            {
                self.end(None)
            }
            CallUpdate::Event(CallEvent::Service { running: false, .. }) => self.end(None),
            CallUpdate::Event(CallEvent::AudioControl { microphone_muted }) => {
                match self.call.as_mut() {
                    Some(call) if call.muted != *microphone_muted => {
                        call.muted = *microphone_muted;
                        vec![Op::Muted {
                            call: call.key.clone(),
                            muted: *microphone_muted,
                        }]
                    }
                    _ => Vec::new(),
                }
            }
            CallUpdate::Event(_) => Vec::new(),
        }
    }
}

/// What CallKit may show for a caller: their name, unless Hide callers is on or there is none.
fn named(name: Option<&str>, hide_callers: bool) -> &str {
    match name.map(str::trim) {
        Some(name) if !hide_callers && !name.is_empty() => name,
        _ => UNNAMED,
    }
}

/// CallKit's actions, as `RatspeakCallKit.swift` numbers them.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Action {
    Answer,
    End,
    Mute(bool),
}

impl Action {
    pub(crate) fn from_code(code: i32, muted: bool) -> Option<Self> {
        Some(match code {
            0 => Self::Answer,
            1 => Self::End,
            2 => Self::Mute(muted),
            _ => return None,
        })
    }
}

/// The host command an action runs: an unanswered ringing call is declined,
/// any other ended.
pub(crate) fn command(
    action: Action,
    call: &str,
    current: Option<(&str, bool, bool)>,
) -> Option<(&'static str, serde_json::Value)> {
    use serde_json::json;
    let (key, incoming, connected) = current?;
    if key != call {
        return None;
    }
    Some(match action {
        Action::Answer if incoming && !connected => {
            ("voice_answer", json!({ "args": { "link_id": call } }))
        }
        Action::Answer => return None,
        Action::End if incoming && !connected => ("voice_reject", json!({})),
        Action::End => ("voice_hangup", json!({})),
        Action::Mute(muted) => (
            "voice_set_microphone_muted",
            json!({ "args": { "muted": muted } }),
        ),
    })
}

/// The host command the page's End or Decline runs: `link_id`'s call as CallKit's End would end it
/// (declined while it rings unanswered), and a call no one tracks here (dialled before its link, or
/// rung by the page alone) hung up.
pub(crate) fn end_command(
    link_id: Option<&str>,
    current: Option<(&str, bool, bool)>,
) -> (&'static str, serde_json::Value) {
    let call = link_id.or(current.map(|(key, _, _)| key));
    call.and_then(|call| command(Action::End, call, current))
        .unwrap_or(("voice_hangup", serde_json::json!({})))
}

/// How the host took an End: it ended the call, or it could not be reached in time, or refused, so
/// CallKit's call ends here and the page says it could not end it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum EndOutcome {
    Ended,
    Failed(String),
}

impl EndOutcome {
    /// `answer` is `None` once the wait ran out.
    pub(crate) fn of<T>(answer: Option<Result<T, ratspeak_ipc_client::ErrorBody>>) -> Self {
        match answer {
            Some(Ok(_)) => Self::Ended,
            Some(Err(error)) => Self::Failed(error.code),
            None => Self::Failed("timeout".into()),
        }
    }

    /// Whether CallKit's call ends here, without the host.
    pub(crate) fn ends_locally(&self) -> bool {
        matches!(self, Self::Failed(_))
    }
}

#[cfg(target_os = "ios")]
pub(crate) use glue::*;

#[cfg(target_os = "ios")]
mod glue {
    use std::ffi::{c_char, CStr};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Mutex, MutexGuard, OnceLock};
    use std::time::Duration;

    use objc2::msg_send;
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::AnyClass;
    use objc2_foundation::NSString;
    use ratspeak_ipc_client::api::voice::SetExternalBusy;
    use ratspeak_ipc_client::api::{attention::Attention, events};
    use ratspeak_shell::{Shell, ShellError};
    use serde::{Deserialize, Serialize};
    use tauri::{AppHandle, Emitter, Manager};

    use super::*;
    use crate::audio_device::{route_call, AudioOutputs, RingtoneMode, RouteArgs};

    /// The page hears what the call screen did, so its own controls follow.
    const ACTION_EVENT: &str = "ios_call_action";
    /// The page hears who rings a call: CallKit, or the page itself where CallKit cannot.
    const RING_EVENT: &str = "ios_call_ring";
    /// The page hears of a call an alert's link opened, before the host shows it.
    const LAUNCH_EVENT: &str = "ios_call_launch";
    /// How long a call rung from a link waits for the host to show it.
    const CONFIRM_WAIT: Duration = Duration::from_secs(3);
    /// The page reads the call's outputs again when a headset or Bluetooth device comes or goes.
    const ROUTE_EVENT: &str = "call_audio_route_changed";
    /// How long an Answer from an alert waits for the host to attach.
    const ANSWER_WAIT: Duration = Duration::from_secs(20);

    static TRACKER: Mutex<Tracker> = Mutex::new(Tracker { call: None });
    /// Who rings the call the page may show (`ios_call_ring`).
    static RING: Mutex<Option<Ring>> = Mutex::new(None);
    /// An alert's Answer for this call, until it is answered.
    static ANSWER: Mutex<Option<String>> = Mutex::new(None);
    /// The call an alert's link opened, until it connects or ends (`ios_call_launch`).
    static LAUNCH: Mutex<Option<Launch>> = Mutex::new(None);
    /// The phone is on another call (`CXCallObserver`).
    static OTHER_CALL: AtomicBool = AtomicBool::new(false);
    static APP: OnceLock<AppHandle> = OnceLock::new();
    static SOUND: AtomicBool = AtomicBool::new(false);

    fn tracker() -> MutexGuard<'static, Tracker> {
        TRACKER.lock().unwrap_or_else(|error| error.into_inner())
    }

    fn with_class(name: &std::ffi::CStr, call: impl FnOnce(&AnyClass)) {
        if let Some(class) = AnyClass::get(name) {
            autoreleasepool(|_| call(class));
        }
    }

    fn callkit(op: &Op) {
        with_class(c"RatspeakCallKit", |class| {
            // SAFETY: each selector takes NSStrings, an NSInteger or a BOOL, as
            // `RatspeakCallKit.swift` declares them, and returns nothing.
            match op {
                Op::Incoming {
                    call,
                    name,
                    linked: false,
                    ..
                } => {
                    let (call, name) = (NSString::from_str(call), NSString::from_str(name));
                    let _: () = unsafe { msg_send![class, reportIncoming: &*call, name: &*name] };
                }
                Op::Incoming {
                    call,
                    name,
                    linked: true,
                    answer,
                } => {
                    let (call, name) = (NSString::from_str(call), NSString::from_str(name));
                    let answer = *answer;
                    let _: () = unsafe {
                        msg_send![class, reportLinked: &*call, name: &*name, answer: answer]
                    };
                }
                Op::Name { call, name } => {
                    let (call, name) = (NSString::from_str(call), NSString::from_str(name));
                    let _: () = unsafe { msg_send![class, updateCall: &*call, name: &*name] };
                }
                Op::Outgoing { call, name } => {
                    let (call, name) = (NSString::from_str(call), NSString::from_str(name));
                    let _: () = unsafe { msg_send![class, startOutgoing: &*call, name: &*name] };
                }
                Op::Rekey { from, to } => {
                    let (from, to) = (NSString::from_str(from), NSString::from_str(to));
                    let _: () = unsafe { msg_send![class, rekeyCall: &*from, to: &*to] };
                }
                Op::Connected { call } => {
                    let call = NSString::from_str(call);
                    let _: () = unsafe { msg_send![class, connected: &*call] };
                }
                Op::Ended { call, reason } => {
                    let call = NSString::from_str(call);
                    let reason = *reason as isize;
                    let _: () = unsafe { msg_send![class, ended: &*call, reason: reason] };
                }
                Op::Muted { call, muted } => {
                    let call = NSString::from_str(call);
                    let muted = *muted;
                    let _: () = unsafe { msg_send![class, muted: &*call, on: muted] };
                }
            }
        });
    }

    fn apply(ops: Vec<Op>) {
        if ops.is_empty() {
            return;
        }
        let active = tracker().current().is_some();
        crate::ios_client::set_call(active);
        for op in &ops {
            match op {
                Op::Ended { call, .. } => {
                    forget_ring(call);
                    forget_launch(call);
                }
                Op::Connected { call } => forget_launch(call),
                _ => {}
            }
        }
        ops.iter().for_each(callkit);
    }

    /// A call an alert's link opened, for the page's first paint: its link, the
    /// caller's name and address as the link gives them (none with Hide
    /// callers), and whether it was answered from the alert.
    #[derive(Serialize, Clone, Debug, PartialEq, Eq)]
    pub(crate) struct Launch {
        link_id: String,
        name: Option<String>,
        from: Option<String>,
        answer: bool,
    }

    fn launch_state() -> MutexGuard<'static, Option<Launch>> {
        LAUNCH.lock().unwrap_or_else(|error| error.into_inner())
    }

    fn tell_launch(launch: Option<Launch>) {
        *launch_state() = launch.clone();
        if let Some(app) = APP.get() {
            let _ = app.emit(LAUNCH_EVENT, launch);
        }
    }

    fn forget_launch(call: &str) {
        let known = launch_state()
            .as_ref()
            .is_some_and(|launch| launch.link_id == call);
        if known {
            tell_launch(None);
        }
    }

    /// The page's first look on load: a call an alert's link opened, if one still rings.
    #[tauri::command]
    pub(crate) fn ios_call_launch() -> Option<Launch> {
        launch_state().clone()
    }

    /// From `RatspeakCallKit`: Ratspeak is leaving the front. A call still
    /// ringing unanswered is no longer shown, so Ratspeak Core's alert may
    /// post again if iOS suspends Ratspeak; CallKit keeps the call it holds.
    #[unsafe(no_mangle)]
    extern "C" fn ratspeak_call_resigned() {
        let ringing = tracker()
            .current()
            .is_some_and(|(_, incoming, connected)| incoming && !connected);
        if !ringing {
            return;
        }
        if let Some(shell) = APP.get().and_then(|app| app.try_state::<Shell>()) {
            shell.link.set_visibility(false);
        }
    }

    /// Who rings a call, for the page: `by` is `callkit`, or `page` with why
    /// CallKit did not (`unavailable`, `filtered` by Focus or Do Not Disturb,
    /// `failed`); `answering` once it was answered from CallKit or an alert.
    #[derive(Serialize, Clone, Debug, PartialEq, Eq)]
    pub(crate) struct Ring {
        link_id: String,
        by: &'static str,
        #[serde(skip_serializing_if = "Option::is_none")]
        reason: Option<&'static str>,
        answering: bool,
    }

    fn ring_state() -> MutexGuard<'static, Option<Ring>> {
        RING.lock().unwrap_or_else(|error| error.into_inner())
    }

    fn answer_link() -> MutexGuard<'static, Option<String>> {
        ANSWER.lock().unwrap_or_else(|error| error.into_inner())
    }

    fn tell_ring(ring: Ring) {
        *ring_state() = Some(ring.clone());
        if let Some(app) = APP.get() {
            let _ = app.emit(RING_EVENT, ring);
        }
    }

    fn forget_ring(call: &str) {
        let mut ring = ring_state();
        if ring.as_ref().is_some_and(|ring| ring.link_id == call) {
            *ring = None;
        }
        drop(ring);
        let mut answer = answer_link();
        if answer.as_deref() == Some(call) {
            *answer = None;
        }
    }

    fn answering(call: &str) {
        let ring = ring_state().clone();
        let ring = match ring {
            Some(ring) if ring.link_id == call => Ring {
                answering: true,
                ..ring
            },
            _ => Ring {
                link_id: call.to_owned(),
                by: "callkit",
                reason: None,
                answering: true,
            },
        };
        tell_ring(ring);
    }

    /// The page's first look on load: who rings the call now, if one rings.
    #[tauri::command]
    pub(crate) fn ios_call_ring_state() -> Option<Ring> {
        ring_state().clone()
    }

    /// From `RatspeakCallKit`: CallKit took the call (0), or the page rings it
    /// because CallKit is off here (1), Focus or Do Not Disturb filtered it
    /// (2), or CallKit refused it otherwise (3).
    ///
    /// # Safety
    /// `call` is a NUL-terminated string valid for this call.
    #[unsafe(no_mangle)]
    unsafe extern "C" fn ratspeak_call_ring(call: *const c_char, verdict: i32) {
        if call.is_null() {
            return;
        }
        // SAFETY: the caller's contract above.
        let Ok(call) = unsafe { CStr::from_ptr(call) }.to_str().map(str::to_owned) else {
            return;
        };
        let reason = match verdict {
            0 => None,
            1 => Some("unavailable"),
            2 => Some("filtered"),
            _ => Some("failed"),
        };
        let answered = answer_link().take_if(|answer| *answer == call).is_some();
        let was_answering = ring_state()
            .as_ref()
            .is_some_and(|ring| ring.link_id == call && ring.answering);
        // CallKit keeps an alert's Answer it took; one it could not take waits for the host below.
        if reason.is_none() && answered {
            *answer_link() = Some(call.clone());
        }
        tell_ring(Ring {
            link_id: call.clone(),
            by: if reason.is_some() { "page" } else { "callkit" },
            reason,
            answering: answered || was_answering,
        });
        // An alert's Answer CallKit could not take is answered here.
        if reason.is_some() && answered {
            tauri::async_runtime::spawn(async move { run(Action::Answer, &call).await });
        }
    }

    /// From `RatspeakCallKit`'s call observer: the phone is on a call that is not Ratspeak's.
    #[unsafe(no_mangle)]
    extern "C" fn ratspeak_other_call(active: bool) {
        if OTHER_CALL.swap(active, Ordering::AcqRel) == active {
            return;
        }
        if let Some(app) = APP.get() {
            let app = app.clone();
            tauri::async_runtime::spawn(async move { tell_busy(&app, active).await });
        }
    }

    async fn tell_busy(app: &AppHandle, busy: bool) {
        let Some(shell) = app.try_state::<Shell>() else {
            return;
        };
        if let Err(error) = shell.link.invoke(&SetExternalBusy { busy }).await {
            tracing::debug!(reason = "external_busy_failed", code = %error.code, "the host did not hear of the other call");
        }
    }

    pub(crate) fn install(app: &AppHandle) {
        let _ = APP.set(app.clone());
        with_class(c"RatspeakCallKit", |class| {
            // SAFETY: `observeOtherCalls` and `observeApp` take nothing and return nothing.
            let _: () = unsafe { msg_send![class, observeOtherCalls] };
            let _: () = unsafe { msg_send![class, observeApp] };
        });
        // Each connection starts with the line free: a new one hears of a call already on.
        if let Some(shell) = app.try_state::<Shell>() {
            let mut states = shell.link.subscribe_state();
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let mut attached = false;
                loop {
                    let now = states.borrow_and_update().is_attached();
                    if now && !attached && OTHER_CALL.load(Ordering::Acquire) {
                        tell_busy(&app, true).await;
                    }
                    attached = now;
                    if states.changed().await.is_err() {
                        break;
                    }
                }
            });
        }
        ratspeak_shell::observe(app, |app, event| {
            if let Some(Ok(Attention::Call { link_id, name, .. })) =
                ratspeak_ipc_client::event_payload::<events::Attention>(event)
            {
                let hide = crate::hide_callers::hidden(app);
                let ops = tracker().attention(&link_id, &name, hide);
                apply(ops);
            } else if let Some(Ok(update)) =
                ratspeak_ipc_client::event_payload::<events::VoiceCallUpdate>(event)
            {
                let hide = crate::hide_callers::hidden(app);
                let ops = tracker().update(&update, hide);
                apply(ops);
            }
        });
        // The alert's ringtone, once, where the tunnel finds it.
        if let Some(paths) = ratspeak_shell::ios_group::paths() {
            let path = paths
                .container()
                .join("Library/Sounds")
                .join(crate::ios_alerts::CALL_SOUND);
            let app = app.clone();
            std::thread::spawn(move || {
                let existed = path.is_file();
                let ready = existed || write_alert_sound(&path);
                SOUND.store(ready, Ordering::Release);
                // A registration made while it was written named no sound.
                if ready && !existed {
                    tauri::async_runtime::spawn(
                        async move { crate::ios_alerts::register(&app).await },
                    );
                }
            });
        }
    }

    fn write_alert_sound(path: &std::path::Path) -> bool {
        if path
            .parent()
            .is_some_and(|dir| std::fs::create_dir_all(dir).is_err())
        {
            return false;
        }
        let mut written = false;
        with_class(c"RatspeakRingtone", |class| {
            let path = NSString::from_str(&path.to_string_lossy());
            // SAFETY: `writeAlertSound:` takes an NSString path and returns BOOL.
            written = unsafe { msg_send![class, writeAlertSound: &*path] };
        });
        written
    }

    pub(crate) fn alert_sound_ready() -> bool {
        SOUND.load(Ordering::Acquire)
    }

    /// Waits, up to `wait`, for the host's link to attach.
    async fn attached(shell: &Shell, wait: Duration) -> bool {
        let mut states = shell.link.subscribe_state();
        tokio::time::timeout(wait, async {
            while !states.borrow_and_update().is_attached() {
                if states.changed().await.is_err() {
                    return false;
                }
            }
            true
        })
        .await
        .unwrap_or(false)
    }

    /// The host's call, as its status says now.
    async fn host_snapshot(shell: &Shell) -> Option<CallUpdate> {
        match shell
            .link
            .call("voice_status", serde_json::Value::Null)
            .await
        {
            Ok(ratspeak_ipc_client::CallReply::Json(status)) => status
                .get("snapshot")
                .filter(|value| !value.is_null())
                .and_then(|snapshot| serde_json::from_value::<CallUpdate>(snapshot.clone()).ok()),
            _ => None,
        }
    }

    /// A call's link from Ratspeak Core's alert. The page draws it first, ringing
    /// and named, or on Connecting… for Answer; CallKit hears of it only if
    /// Ratspeak is in the background (`reportLinked`), and an Answer starts it as
    /// CallKit's. The host's snapshot then confirms it, or ends a call that no
    /// longer rings.
    pub(crate) fn ring_from_link(
        app: &AppHandle,
        call: String,
        name: Option<String>,
        from: Option<String>,
        answer: bool,
    ) {
        // Core's link names the caller only without Hide callers; the host's value wins once heard.
        let hide = crate::hide_callers::known(app).unwrap_or(false);
        if answer {
            *answer_link() = Some(call.clone());
        }
        let ops = tracker().link(&call, name.as_deref(), hide, answer);
        let reported = ops.iter().any(|op| matches!(op, Op::Incoming { .. }));
        if reported {
            tell_launch(Some(Launch {
                link_id: call.clone(),
                name: name.filter(|_| !hide),
                from,
                answer,
            }));
        }
        if answer {
            answering(&call);
        }
        apply(ops);
        // A call CallKit already holds is answered through it, else through the host.
        if answer && !reported {
            let mut answered = false;
            with_class(c"RatspeakCallKit", |class| {
                let call = NSString::from_str(&call);
                // SAFETY: `answer:` takes an NSString and returns BOOL.
                answered = unsafe { msg_send![class, answer: &*call] };
            });
            if !answered {
                *answer_link() = None;
                let call = call.clone();
                tauri::async_runtime::spawn(async move { run(Action::Answer, &call).await });
            }
        }
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let Some(shell) = app.try_state::<Shell>() else {
                return;
            };
            // A slow host keeps the ring; one never reached ends it.
            if !attached(&shell, CONFIRM_WAIT).await && !attached(&shell, ANSWER_WAIT).await {
                let ops = tracker().expire(&call);
                apply(ops);
                return;
            }
            // The answer itself is CallKit's, or the page's verdict's where CallKit cannot.
            let hide = crate::hide_callers::refresh(&app).await;
            if let Some(update) = host_snapshot(&shell).await {
                let ops = tracker().update(&update, hide);
                apply(ops);
            }
        });
    }

    async fn run(action: Action, call: &str) {
        let Some(app) = APP.get() else { return };
        let Some(shell) = app.try_state::<Shell>() else {
            return;
        };
        // An action taken before the host attached (CallKit's Answer from an alert) waits for it.
        if !attached(&shell, ANSWER_WAIT).await {
            return;
        }
        let current = tracker()
            .current()
            .map(|(key, incoming, connected)| (key.to_owned(), incoming, connected));
        let Some((name, payload)) = command(
            action,
            call,
            current
                .as_ref()
                .map(|(key, incoming, connected)| (key.as_str(), *incoming, *connected)),
        ) else {
            return;
        };
        if let Err(error) = shell.link.call(name, payload).await {
            tracing::warn!(reason = "call_action_failed", code = %error.code, call = name, "the call screen's action failed");
        }
    }

    #[derive(Deserialize)]
    pub(crate) struct AnswerArgs {
        link_id: String,
    }

    /// The page's Answer: a call ringing in front starts as CallKit's first, so
    /// CallKit shows no incoming UI and its audio session is ready before the
    /// host opens the call's streams; then the host answers it. A refusal takes
    /// CallKit's call back, and the call rings on the page again.
    #[tauri::command]
    pub(crate) async fn ios_call_answer(
        app: AppHandle,
        args: AnswerArgs,
    ) -> Result<serde_json::Value, ShellError> {
        let link = args.link_id;
        if link.len() != 32 || !link.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(ShellError::new("bad_request", "Call link is invalid"));
        }
        let call = link.clone();
        let started = on_main(&app, move || {
            let mut started = false;
            with_class(c"RatspeakCallKit", |class| {
                let call = NSString::from_str(&call);
                // SAFETY: `answerInApp:` takes an NSString and returns BOOL.
                started = unsafe { msg_send![class, answerInApp: &*call] };
            });
            started
        })
        .await
        .unwrap_or(false);
        let Some(shell) = app.try_state::<Shell>() else {
            return Err(ShellError::new(
                "host_unavailable",
                "Ratspeak Core is not reachable",
            ));
        };
        let answered = shell
            .link
            .call(
                "voice_answer",
                serde_json::json!({ "args": { "link_id": link } }),
            )
            .await;
        match answered {
            Ok(ratspeak_ipc_client::CallReply::Json(reply)) => Ok(reply),
            Ok(ratspeak_ipc_client::CallReply::Binary(_)) => Ok(serde_json::Value::Null),
            Err(error) => {
                if started {
                    with_class(c"RatspeakCallKit", |class| {
                        let call = NSString::from_str(&link);
                        // SAFETY: `answerFailed:` takes an NSString and returns nothing.
                        let _: () = unsafe { msg_send![class, answerFailed: &*call] };
                    });
                }
                Err(error.into())
            }
        }
    }

    /// How long an End waits for the host before CallKit's call ends here.
    const END_WAIT: Duration = Duration::from_secs(5);

    #[derive(Deserialize)]
    pub(crate) struct EndArgs {
        #[serde(default)]
        link_id: Option<String>,
    }

    /// The page's End or Decline. The host ends the call; one it cannot end in time (unreachable,
    /// refused) ends CallKit's call here, so the phone never stays in a call it cannot end, and the
    /// page says it could not end it.
    #[tauri::command]
    pub(crate) async fn ios_call_end(
        app: AppHandle,
        args: EndArgs,
    ) -> Result<serde_json::Value, ShellError> {
        let link = args
            .link_id
            .filter(|link| link.len() == 32 && link.bytes().all(|byte| byte.is_ascii_hexdigit()));
        let current = tracker()
            .current()
            .map(|(key, incoming, connected)| (key.to_owned(), incoming, connected));
        let current = current
            .as_ref()
            .map(|(key, incoming, connected)| (key.as_str(), *incoming, *connected));
        let (name, payload) = end_command(link.as_deref(), current);
        let call = link.or(current.map(|(key, _, _)| key.to_owned()));
        let answer = match app.try_state::<Shell>() {
            Some(shell) => tokio::time::timeout(END_WAIT, shell.link.call(name, payload))
                .await
                .ok(),
            None => Some(Err(ratspeak_ipc_client::ErrorBody::new(
                ratspeak_ipc_client::codes::HOST_UNAVAILABLE,
                "Ratspeak Core is not reachable",
            ))),
        };
        let outcome = EndOutcome::of(answer);
        match &outcome {
            EndOutcome::Ended => tracing::info!(call = name, "call ended here"),
            EndOutcome::Failed(code) => tracing::warn!(
                reason = "end_failed",
                call = name,
                code = %code,
                "the host did not end the call; CallKit's call ends here"
            ),
        }
        if outcome.ends_locally() {
            if let Some(call) = call {
                with_class(c"RatspeakCallKit", |class| {
                    let call = NSString::from_str(&call);
                    // SAFETY: `endLocally:` takes an NSString and returns nothing.
                    let _: () = unsafe { msg_send![class, endLocally: &*call] };
                });
            }
        }
        match outcome {
            EndOutcome::Ended => Ok(serde_json::json!({ "ok": true })),
            EndOutcome::Failed(code) => Err(ShellError::new(code, "Couldn't end the call")),
        }
    }

    #[derive(Serialize, Clone)]
    struct CallAction {
        action: &'static str,
        link_id: String,
    }

    /// From `RatspeakCallKit`'s delegate: the call screen answered, ended or muted.
    ///
    /// # Safety
    /// `call` is a NUL-terminated string valid for this call.
    #[unsafe(no_mangle)]
    unsafe extern "C" fn ratspeak_call_action(code: i32, call: *const c_char, muted: bool) {
        if call.is_null() {
            return;
        }
        // SAFETY: the caller's contract above.
        let Ok(call) = unsafe { CStr::from_ptr(call) }.to_str().map(str::to_owned) else {
            return;
        };
        let Some(action) = Action::from_code(code, muted) else {
            return;
        };
        let Some(app) = APP.get() else { return };
        let name = match action {
            Action::Answer => "answer",
            Action::End => "end",
            Action::Mute(_) => "mute",
        };
        if action == Action::Answer {
            *answer_link() = None;
            answering(&call);
        }
        let _ = app.emit(
            ACTION_EVENT,
            CallAction {
                action: name,
                link_id: call.clone(),
            },
        );
        tauri::async_runtime::spawn(async move { run(action, &call).await });
    }

    /// From `RatspeakRingtone`: the call's route, outputs or volume moved. The page shows what
    /// this says (the route's one owner), with no read of its own in between.
    ///
    /// # Safety
    /// `outputs` is a NUL-terminated string valid for this call.
    #[unsafe(no_mangle)]
    unsafe extern "C" fn ratspeak_audio_route_changed(outputs: *const c_char) {
        if outputs.is_null() {
            return;
        }
        // SAFETY: the caller's contract above.
        let json = unsafe { CStr::from_ptr(outputs) }.to_string_lossy();
        let outputs = AudioOutputs::parse(&json);
        tracing::info!(
            role = outputs.role_kind(),
            current = outputs.current_kind(),
            volume = outputs.volume_percent(),
            "call route"
        );
        if let Some(app) = APP.get() {
            let _ = app.emit(ROUTE_EVENT, outputs);
        }
    }

    #[derive(Serialize)]
    pub(crate) struct RingtoneStarted {
        started: bool,
    }

    #[derive(Serialize)]
    pub(crate) struct RingtoneStopped {
        stopped: bool,
    }

    #[derive(Serialize)]
    pub(crate) struct RouteApplied {
        applied: bool,
    }

    /// `RatspeakRingtone` keeps its own engine on the main thread.
    async fn on_main<T: Send + 'static>(
        app: &AppHandle,
        job: impl FnOnce() -> T + Send + 'static,
    ) -> Option<T> {
        let (answer, answered) = tokio::sync::oneshot::channel();
        app.run_on_main_thread(move || {
            let _ = answer.send(job());
        })
        .ok()?;
        tokio::time::timeout(Duration::from_secs(5), answered)
            .await
            .ok()?
            .ok()
    }

    #[tauri::command]
    pub(crate) async fn voice_ringtone_play(
        app: AppHandle,
        mode: RingtoneMode,
    ) -> Result<RingtoneStarted, ShellError> {
        let mode = mode.name();
        let started = on_main(&app, move || {
            let mut started = false;
            with_class(c"RatspeakRingtone", |class| {
                let mode = NSString::from_str(mode);
                // SAFETY: `play:` takes an NSString and returns BOOL.
                started = unsafe { msg_send![class, play: &*mode] };
            });
            started
        })
        .await
        .unwrap_or(false);
        Ok(RingtoneStarted { started })
    }

    #[tauri::command]
    pub(crate) async fn voice_ringtone_stop(app: AppHandle) -> Result<RingtoneStopped, ShellError> {
        let stopped = on_main(&app, || {
            with_class(c"RatspeakRingtone", |class| {
                // SAFETY: `stop` takes nothing and returns nothing.
                let _: () = unsafe { msg_send![class, stop] };
            });
            true
        })
        .await
        .unwrap_or(false);
        Ok(RingtoneStopped { stopped })
    }

    #[tauri::command]
    pub(crate) async fn voice_call_audio_route(
        app: AppHandle,
        args: RouteArgs,
    ) -> Result<RouteApplied, ShellError> {
        let Some((action, role, _token)) = route_call(args) else {
            return Err(ShellError::new(
                "bad_request",
                "Call audio route is invalid",
            ));
        };
        let applied = on_main(&app, move || {
            let mut applied = false;
            with_class(c"RatspeakRingtone", |class| {
                let (action, role) = (NSString::from_str(action), NSString::from_str(&role));
                // SAFETY: `route:role:` takes two NSStrings and returns BOOL.
                applied = unsafe { msg_send![class, route: &*action, role: &*role] };
            });
            applied
        })
        .await
        .unwrap_or(false);
        Ok(RouteApplied { applied })
    }

    /// The call's outputs for the page's Audio sheet: the iPhone, its speaker, and each headset,
    /// Bluetooth device, or car the session offers, with the one in use.
    #[tauri::command]
    pub(crate) async fn voice_call_audio_outputs(
        app: AppHandle,
    ) -> Result<AudioOutputs, ShellError> {
        let json = on_main(&app, || {
            let mut json = String::new();
            with_class(c"RatspeakRingtone", |class| {
                // SAFETY: `outputs` takes nothing and returns an NSString.
                let outputs: Option<Retained<NSString>> = unsafe { msg_send![class, outputs] };
                if let Some(outputs) = outputs {
                    json = outputs.to_string();
                }
            });
            json
        })
        .await
        .unwrap_or_default();
        Ok(AudioOutputs::parse(&json))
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

    fn event(event: CallEvent) -> CallUpdate {
        CallUpdate::Event(event)
    }

    #[test]
    fn a_ringing_call_is_reported_once_named_then_answered_and_ended() {
        let mut calls = Tracker::default();
        let incoming = event(CallEvent::Incoming(IncomingCall {
            link_id: LINK.into(),
            remote_identity: PEER.into(),
            remote_lxmf_destination: PEER.into(),
            remote_name: None,
        }));
        assert_eq!(
            calls.update(&incoming, false),
            vec![Op::Incoming {
                call: LINK.into(),
                name: UNNAMED.into(),
                linked: false,
                answer: false
            }]
        );
        assert_eq!(calls.update(&incoming, false), vec![], "reported once");
        assert_eq!(
            calls.attention(LINK, "Alice", false),
            vec![Op::Name {
                call: LINK.into(),
                name: "Alice".into()
            }]
        );
        assert_eq!(
            calls.update(&snapshot(LINK, "incoming", "ringing"), false),
            vec![]
        );
        assert_eq!(calls.current(), Some((LINK, true, false)));
        assert_eq!(
            calls.update(&snapshot(LINK, "incoming", "established"), false),
            vec![Op::Connected { call: LINK.into() }]
        );
        assert_eq!(
            calls.update(&snapshot(LINK, "incoming", "established"), false),
            vec![]
        );
        assert_eq!(
            calls.update(
                &event(CallEvent::AudioControl {
                    microphone_muted: true
                }),
                false
            ),
            vec![Op::Muted {
                call: LINK.into(),
                muted: true
            }]
        );
        assert_eq!(
            calls.update(
                &event(CallEvent::AudioControl {
                    microphone_muted: true
                }),
                false
            ),
            vec![]
        );
        assert_eq!(
            calls.update(
                &event(CallEvent::Terminated {
                    link_id: OTHER.into(),
                    reason: None
                }),
                false
            ),
            vec![],
            "another link's end"
        );
        assert_eq!(
            calls.update(
                &event(CallEvent::Terminated {
                    link_id: LINK.into(),
                    reason: None
                }),
                false
            ),
            vec![Op::Ended {
                call: LINK.into(),
                reason: End::Remote
            }]
        );
        assert_eq!(calls.current(), None);
    }

    #[test]
    fn hide_callers_and_a_missed_call_name_no_one() {
        let mut calls = Tracker::default();
        assert_eq!(
            calls.attention(LINK, "Alice", true),
            vec![Op::Incoming {
                call: LINK.into(),
                name: UNNAMED.into(),
                linked: false,
                answer: false
            }]
        );
        assert_eq!(
            calls.attention(OTHER, "Bob", false),
            vec![],
            "one call at a time"
        );
        assert_eq!(
            calls.update(&idle(), false),
            vec![Op::Ended {
                call: LINK.into(),
                reason: End::Unanswered
            }]
        );
        assert_eq!(calls.update(&idle(), false), vec![]);
    }

    #[test]
    fn an_outgoing_call_starts_pending_takes_its_link_and_connects() {
        let mut calls = Tracker::default();
        assert_eq!(
            calls.update(
                &event(CallEvent::OutgoingPending {
                    remote_identity: PEER.into(),
                    remote_lxmf_destination: PEER.into()
                }),
                false
            ),
            vec![Op::Outgoing {
                call: PENDING.into(),
                name: UNNAMED.into()
            }]
        );
        assert_eq!(
            calls.update(
                &event(CallEvent::Outgoing {
                    link_id: LINK.into(),
                    remote_identity: PEER.into(),
                    remote_lxmf_destination: PEER.into()
                }),
                false
            ),
            vec![Op::Rekey {
                from: PENDING.into(),
                to: LINK.into()
            }]
        );
        assert_eq!(
            calls.update(&snapshot(LINK, "outgoing", "calling"), false),
            vec![]
        );
        assert_eq!(
            calls.update(&snapshot(LINK, "outgoing", "established"), false),
            vec![Op::Connected { call: LINK.into() }]
        );
        assert_eq!(
            calls.update(&idle(), false),
            vec![Op::Ended {
                call: LINK.into(),
                reason: End::Remote
            }]
        );

        assert_eq!(
            calls
                .update(
                    &event(CallEvent::OutgoingPending {
                        remote_identity: PEER.into(),
                        remote_lxmf_destination: PEER.into()
                    }),
                    false
                )
                .len(),
            1
        );
        assert_eq!(
            calls.update(&snapshot(LINK, "outgoing", "calling"), false),
            vec![Op::Rekey {
                from: PENDING.into(),
                to: LINK.into()
            }],
            "a snapshot can name the link first"
        );
        assert_eq!(
            calls.update(
                &event(CallEvent::OutgoingFailed {
                    remote_identity: PEER.into(),
                    remote_lxmf_destination: PEER.into(),
                    message: "no path".into()
                }),
                false
            ),
            vec![Op::Ended {
                call: LINK.into(),
                reason: End::Failed
            }]
        );
    }

    #[test]
    fn a_snapshot_of_another_call_ends_the_old_one_and_a_stopped_service_ends_all() {
        let mut calls = Tracker::default();
        calls.attention(LINK, "Alice", false);
        assert_eq!(
            calls.update(&snapshot(OTHER, "outgoing", "calling"), false),
            vec![
                Op::Ended {
                    call: LINK.into(),
                    reason: End::Unanswered
                },
                Op::Outgoing {
                    call: OTHER.into(),
                    name: UNNAMED.into()
                }
            ]
        );
        assert_eq!(
            calls.update(
                &event(CallEvent::Service {
                    enabled: true,
                    running: false
                }),
                false
            ),
            vec![Op::Ended {
                call: OTHER.into(),
                reason: End::Remote
            }]
        );
    }

    // An alert's link rings CallKit before the host is reached: named as the link says (not with
    // Hide callers), once, and the host's snapshot then confirms it or ends it.
    #[test]
    fn a_link_rings_at_once_and_the_host_confirms_or_ends_it() {
        let mut calls = Tracker::default();
        assert_eq!(
            calls.link(LINK, Some("Jo Lindqvist"), false, false),
            vec![Op::Incoming {
                call: LINK.into(),
                name: "Jo Lindqvist".into(),
                linked: true,
                answer: false
            }]
        );
        assert!(calls.unconfirmed(LINK));
        assert_eq!(
            calls.link(LINK, Some("Jo Lindqvist"), false, false),
            vec![],
            "once"
        );
        assert_eq!(
            calls.update(&snapshot(LINK, "incoming", "ringing"), false),
            vec![],
            "the host shows it ringing"
        );
        assert!(!calls.unconfirmed(LINK));
        assert_eq!(calls.expire(LINK), vec![], "a confirmed call never expires");
        assert_eq!(
            calls.attention(LINK, "Jo", false),
            vec![Op::Name {
                call: LINK.into(),
                name: "Jo".into()
            }]
        );

        // The call rang out before Ratspeak opened: unanswered.
        let mut calls = Tracker::default();
        calls.link(LINK, Some("Jo"), false, false);
        assert_eq!(
            calls.update(&idle(), false),
            vec![Op::Ended {
                call: LINK.into(),
                reason: End::Unanswered
            }]
        );
        // It no longer rings (the caller went): ended by the other side.
        let mut calls = Tracker::default();
        calls.link(LINK, None, false, false);
        assert_eq!(
            calls.update(&snapshot(LINK, "incoming", "rejected"), false),
            vec![Op::Ended {
                call: LINK.into(),
                reason: End::Remote
            }]
        );
        // Another call meanwhile: this one ends, unanswered.
        let mut calls = Tracker::default();
        calls.link(LINK, Some("Jo"), false, false);
        assert_eq!(
            calls.update(&snapshot(OTHER, "incoming", "ringing"), false)[0],
            Op::Ended {
                call: LINK.into(),
                reason: End::Unanswered
            }
        );
        // The host never reached: it could not connect.
        let mut calls = Tracker::default();
        calls.link(LINK, Some("Jo"), false, false);
        assert_eq!(
            calls.expire(LINK),
            vec![Op::Ended {
                call: LINK.into(),
                reason: End::Failed
            }]
        );
        // The host's own event confirms it too.
        let mut calls = Tracker::default();
        calls.link(LINK, Some("Jo"), false, false);
        calls.update(
            &event(CallEvent::Incoming(IncomingCall {
                link_id: LINK.into(),
                remote_identity: PEER.into(),
                remote_lxmf_destination: PEER.into(),
                remote_name: None,
            })),
            false,
        );
        assert!(!calls.unconfirmed(LINK));

        // Hide callers, or no name: CallKit names no one.
        for (name, hide) in [(Some("Jo"), true), (None, false), (Some("  "), false)] {
            let mut calls = Tracker::default();
            assert_eq!(
                calls.link(LINK, name, hide, false),
                vec![Op::Incoming {
                    call: LINK.into(),
                    name: UNNAMED.into(),
                    linked: true,
                    answer: false
                }],
                "{name:?} {hide}"
            );
        }
        // A call already known is not rung again from a link.
        let mut calls = Tracker::default();
        calls.attention(OTHER, "Al", false);
        assert_eq!(calls.link(LINK, Some("Jo"), false, false), vec![]);
    }

    // Every call is named as the host names its peer: an unnamed ring takes the link's or the host's
    // name, a better name replaces an old one, and Hide callers names no one.
    #[test]
    fn every_call_is_named_and_a_link_renames_an_unnamed_ring() {
        let named_snapshot = |name: Option<&str>| match snapshot(LINK, "incoming", "ringing") {
            CallUpdate::Snapshot(mut snapshot) => {
                snapshot.active_call.as_mut().unwrap().remote_name = name.map(str::to_owned);
                CallUpdate::Snapshot(snapshot)
            }
            other => other,
        };
        let incoming = |name: Option<&str>| {
            event(CallEvent::Incoming(IncomingCall {
                link_id: LINK.into(),
                remote_identity: PEER.into(),
                remote_lxmf_destination: PEER.into(),
                remote_name: name.map(str::to_owned),
            }))
        };
        let ring = |name: &str| Op::Incoming {
            call: LINK.into(),
            name: name.into(),
            linked: false,
            answer: false,
        };
        let rename = |name: &str| Op::Name {
            call: LINK.into(),
            name: name.into(),
        };

        let mut calls = Tracker::default();
        assert_eq!(
            calls.update(&named_snapshot(Some("Jo Lindqvist")), false),
            vec![ring("Jo Lindqvist")]
        );
        assert_eq!(
            calls.update(&named_snapshot(Some("Jo Lindqvist")), false),
            vec![]
        );

        let mut calls = Tracker::default();
        assert_eq!(calls.update(&incoming(Some("Jo")), false), vec![ring("Jo")]);

        // The host's event won the race unnamed: the link's name then names it.
        let mut calls = Tracker::default();
        assert_eq!(calls.update(&incoming(None), false), vec![ring(UNNAMED)]);
        assert_eq!(
            calls.link(LINK, Some("Jo"), false, false),
            vec![rename("Jo")]
        );
        assert_eq!(calls.link(LINK, Some("Jo"), false, false), vec![], "once");
        assert_eq!(
            calls.update(&named_snapshot(None), false),
            vec![],
            "no name keeps the name"
        );
        assert_eq!(
            calls.update(&named_snapshot(Some("Jo L")), false),
            vec![rename("Jo L")]
        );
        assert_eq!(
            calls.link(OTHER, Some("Al"), false, false),
            vec![],
            "another call's link"
        );

        // Hide callers: no one is named, and nothing renames it.
        let mut calls = Tracker::default();
        assert_eq!(
            calls.update(&named_snapshot(Some("Jo")), true),
            vec![ring(UNNAMED)]
        );
        assert_eq!(calls.update(&incoming(Some("Jo")), true), vec![]);
        assert_eq!(calls.link(LINK, Some("Jo"), true, false), vec![]);
        assert_eq!(calls.attention(LINK, "Jo", true), vec![]);
    }

    // A dialled call shows a name, never the peer's address, and none with Hide callers.
    #[test]
    fn an_outgoing_call_is_named_never_addressed() {
        let named =
            |link: &str, status: &str, name: Option<&str>| match snapshot(link, "outgoing", status)
            {
                CallUpdate::Snapshot(mut snapshot) => {
                    snapshot.active_call.as_mut().unwrap().remote_name = name.map(str::to_owned);
                    CallUpdate::Snapshot(snapshot)
                }
                other => other,
            };
        let pending = event(CallEvent::OutgoingPending {
            remote_identity: PEER.into(),
            remote_lxmf_destination: PEER.into(),
        });

        let mut calls = Tracker::default();
        assert_eq!(
            calls.update(&pending, false),
            vec![Op::Outgoing {
                call: PENDING.into(),
                name: UNNAMED.into()
            }]
        );
        assert_eq!(
            calls.update(&named(LINK, "calling", Some("Jo")), false),
            vec![
                Op::Rekey {
                    from: PENDING.into(),
                    to: LINK.into()
                },
                Op::Name {
                    call: LINK.into(),
                    name: "Jo".into()
                }
            ]
        );

        let mut calls = Tracker::default();
        assert_eq!(
            calls.update(&named(LINK, "calling", Some("Jo")), false),
            vec![Op::Outgoing {
                call: LINK.into(),
                name: "Jo".into()
            }]
        );

        let mut calls = Tracker::default();
        calls.update(&pending, true);
        assert_eq!(
            calls.update(&named(LINK, "calling", Some("Jo")), true),
            vec![Op::Rekey {
                from: PENDING.into(),
                to: LINK.into()
            }]
        );
        let mut calls = Tracker::default();
        assert_eq!(
            calls.update(&named(LINK, "calling", Some("Jo")), true),
            vec![Op::Outgoing {
                call: LINK.into(),
                name: UNNAMED.into()
            }]
        );
    }

    // A link's call goes to CallKit only from the background; in front the page rings it, and an
    // Answer link starts it as CallKit's call there.
    #[test]
    fn a_link_rings_on_the_page_in_front_and_answers_with_it() {
        let mut calls = Tracker::default();
        assert_eq!(
            calls.link(LINK, Some("Jo"), false, true),
            vec![Op::Incoming {
                call: LINK.into(),
                name: "Jo".into(),
                linked: true,
                answer: true
            }]
        );
        let swift = include_str!("../gen/apple/Sources/ratspeak/RatspeakCallKit.swift");
        assert!(swift.contains("@objc(reportLinked:name:answer:)"));
        assert!(swift.contains("guard UIApplication.shared.applicationState == .background else {"));
        assert!(swift.contains("if answer { _ = answerHere(call, tellHost: true) }"));
    }

    #[test]
    fn the_call_screen_runs_the_hosts_command_for_its_own_call_only() {
        use serde_json::json;
        let ringing = Some((LINK, true, false));
        let live = Some((LINK, true, true));
        assert_eq!(
            command(Action::Answer, LINK, ringing),
            Some(("voice_answer", json!({ "args": { "link_id": LINK } })))
        );
        assert_eq!(command(Action::Answer, LINK, live), None);
        assert_eq!(
            command(Action::End, LINK, ringing),
            Some(("voice_reject", json!({})))
        );
        assert_eq!(
            command(Action::End, LINK, live),
            Some(("voice_hangup", json!({})))
        );
        assert_eq!(
            command(Action::End, LINK, Some((LINK, false, false))),
            Some(("voice_hangup", json!({})))
        );
        assert_eq!(
            command(Action::Mute(true), LINK, live),
            Some((
                "voice_set_microphone_muted",
                json!({ "args": { "muted": true } })
            ))
        );
        assert_eq!(command(Action::End, OTHER, live), None, "another call");
        assert_eq!(command(Action::End, LINK, None), None);
        assert_eq!(Action::from_code(2, true), Some(Action::Mute(true)));
        assert_eq!(Action::from_code(3, false), None);
        let swift = include_str!("../gen/apple/Sources/ratspeak/RatspeakCallKit.swift");
        for (code, name) in [(0, "answer"), (1, "end"), (2, "mute")] {
            assert!(
                swift.contains(&format!("static let {name}: Int32 = {code}\n")),
                "{name}"
            );
        }
        for (reason, name) in [
            (End::Remote, "remoteEnded"),
            (End::Unanswered, "unanswered"),
            (End::Failed, "failed"),
        ] {
            assert!(
                swift.contains(&format!("case {}: return .{name}\n", reason as i32)),
                "{name}"
            );
        }
    }

    #[test]
    fn end_always_ends_a_call_the_host_could_not_end_here() {
        use ratspeak_ipc_client::ErrorBody;
        use serde_json::json;
        let ringing = Some((LINK, true, false));
        let live = Some((LINK, true, true));
        assert_eq!(
            end_command(Some(LINK), ringing),
            ("voice_reject", json!({})),
            "declined"
        );
        assert_eq!(end_command(Some(LINK), live), ("voice_hangup", json!({})));
        assert_eq!(
            end_command(None, ringing),
            ("voice_reject", json!({})),
            "the call tracked here"
        );
        assert_eq!(
            end_command(Some(LINK), None),
            ("voice_hangup", json!({})),
            "dialled before its link"
        );
        assert_eq!(end_command(None, None), ("voice_hangup", json!({})));
        assert_eq!(
            end_command(Some(OTHER), live),
            ("voice_hangup", json!({})),
            "a call the page alone knows still hangs up"
        );
        let ended = EndOutcome::of::<()>(Some(Ok(())));
        assert_eq!(ended, EndOutcome::Ended);
        assert!(!ended.ends_locally(), "the host's end ends CallKit's call");
        let refused = EndOutcome::of::<()>(Some(Err(ErrorBody::new("host_unavailable", "gone"))));
        assert_eq!(refused, EndOutcome::Failed("host_unavailable".into()));
        assert!(refused.ends_locally());
        let silent = EndOutcome::of::<()>(None);
        assert_eq!(
            silent,
            EndOutcome::Failed("timeout".into()),
            "no answer in time"
        );
        assert!(silent.ends_locally());
    }
}
