//! Ratspeak starts Ratspeak Core when no host answers: quietly, with
//! no window, once a minute and three times in ten at most, and never while
//! something blocks a host. Settings › Start Ratspeak Core automatically
//! turns it off; the choice is this app's own, so it holds with no host.
//! While Ratspeak Core is not installed it looks again every minute and
//! whenever the window comes back. Installed but not set up (its own
//! agreement not accepted), no host of Core's runs: Ratspeak opens Core's
//! window on its agreement once, then waits for Agree, which starts the host.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use std::time::{Duration, Instant};
use tokio::sync::Notify;

use ratspeak_ipc_client::HostState;
use ratspeak_shell::{Blocked, Shell, ShellError};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Listener, Manager};

use crate::preferences;

pub const EVENT: &str = "network_autostart";
const KEY: &str = "network_autostart";
/// Ratspeak Core's own supervisor restarts a crashed host within a second.
const GRACE: Duration = Duration::from_secs(2);
/// How long a quiet start may take before the gate offers the button.
const ARRIVAL: Duration = Duration::from_secs(20);
const SPACING: Duration = Duration::from_secs(60);
const WINDOW: Duration = Duration::from_secs(600);
const PER_WINDOW: usize = 3;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Phase {
    #[default]
    Idle,
    Launching,
    NotInstalled,
    /// Ratspeak Core's agreement waits in its window.
    Setup,
    GaveUp,
    /// The person turned Ratspeak Core off (`.ratspeak-host.off`): no quiet start.
    TurnedOff,
}

impl Phase {
    pub fn name(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Launching => "launching",
            Self::NotInstalled => "not_installed",
            Self::Setup => "setup",
            Self::GaveUp => "gave_up",
            Self::TurnedOff => "off",
        }
    }
}

/// Launch times within the last ten minutes.
#[derive(Default)]
struct Budget(VecDeque<Instant>);

impl Budget {
    fn allows(&mut self, now: Instant) -> bool {
        while self
            .0
            .front()
            .is_some_and(|at| now.duration_since(*at) >= WINDOW)
        {
            self.0.pop_front();
        }
        self.0.len() < PER_WINDOW
            && self
                .0
                .back()
                .is_none_or(|at| now.duration_since(*at) >= SPACING)
    }

    fn record(&mut self, now: Instant) {
        self.0.push_back(now);
    }
}

#[derive(Default)]
pub struct Autostart {
    phase: Mutex<Phase>,
    budget: Mutex<Budget>,
    /// Shut down stopped the host on purpose; nothing starts it again.
    standing_down: AtomicBool,
    /// The window came back: look for Ratspeak Core again now.
    look_again: Notify,
    /// What blocks a host changed, which the host's state does not show
    /// (another copy quit while none answers).
    blocked_changed: Notify,
    /// Ratspeak Core's window was opened on its agreement, once.
    setup_opened: AtomicBool,
}

fn enabled_value(value: &Value) -> bool {
    value.as_bool().unwrap_or(true)
}

pub(crate) fn enabled(app: &AppHandle) -> bool {
    enabled_value(&preferences::get(app, KEY))
}

/// Offered for the default profile only, as Start at login is: another
/// profile's host is not the installed Ratspeak Core's.
fn available() -> bool {
    ratspeak_shell::autostart::serves_default_profile()
}

fn reply(app: &AppHandle) -> Value {
    let phase = app
        .try_state::<Autostart>()
        .map(|autostart| *autostart.phase.lock().unwrap_or_else(|e| e.into_inner()))
        .unwrap_or_default();
    let mut reply =
        json!({ "available": available(), "enabled": enabled(app), "phase": phase.name() });
    // Ratspeak 1.x left its data here: the gate says Ratspeak Core takes it over.
    if phase == Phase::NotInstalled {
        reply["upgrade"] = app
            .try_state::<ratspeak_shell::Shell>()
            .is_some_and(|shell| crate::profile::has_identity(shell.data_root()))
            .into();
    }
    reply
}

fn set_phase(app: &AppHandle, phase: Phase) {
    let Some(autostart) = app.try_state::<Autostart>() else {
        return;
    };
    let mut current = autostart.phase.lock().unwrap_or_else(|e| e.into_inner());
    if *current == phase {
        return;
    }
    *current = phase;
    drop(current);
    tracing::info!(phase = phase.name(), "quiet start");
    let _ = app.emit(EVENT, reply(app));
}

/// Shut down holds every quiet start until it closes Ratspeak, or gives up.
pub fn stand_down(app: &AppHandle, holding: bool) {
    if let Some(autostart) = app.try_state::<Autostart>() {
        autostart.standing_down.store(holding, Ordering::SeqCst);
        if !holding {
            autostart.look_again.notify_one();
        }
    }
}

fn standing_down(app: &AppHandle) -> bool {
    app.try_state::<Autostart>()
        .is_some_and(|autostart| autostart.standing_down.load(Ordering::SeqCst))
}

/// Opening Ratspeak Core by hand starts the budget over.
pub fn user_opened(app: &AppHandle) {
    if let Some(autostart) = app.try_state::<Autostart>() {
        *autostart.budget.lock().unwrap_or_else(|e| e.into_inner()) = Budget::default();
    }
}

pub(crate) fn turned_off(app: &AppHandle) -> bool {
    app.try_state::<Shell>()
        .is_some_and(|shell| ratspeak_ipc_client::owner::turned_off(shell.data_root()))
}

/// Absent with nothing blocking, or stopped by the person's Turn off, which
/// the quiet start then reports and leaves alone.
fn startable(shell: &Shell, state: &HostState) -> bool {
    startable_when(state, shell.blocked())
}

fn startable_when(state: &HostState, blocked: Option<Blocked>) -> bool {
    matches!(state, HostState::Absent) && matches!(blocked, None | Some(Blocked::Stopped))
}

pub fn install(app: &AppHandle) {
    app.manage(Autostart::default());
    if !available() {
        return;
    }
    watch_blocked(app);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let Some(shell) = app.try_state::<Shell>() else {
            return;
        };
        let Some(autostart) = app.try_state::<Autostart>() else {
            return;
        };
        let mut states = shell.link.subscribe_state();
        loop {
            let state = states.borrow_and_update().clone();
            if state.is_attached() {
                set_phase(&app, Phase::Idle);
            } else if startable(&shell, &state) {
                // A host that comes back on its own needs no start.
                let settled = tokio::time::timeout(GRACE, states.changed()).await;
                if matches!(settled, Ok(Err(_))) {
                    return;
                }
                if settled.is_err() && startable(&shell, &shell.link.state()) {
                    try_start(&app, &mut states).await;
                }
                continue;
            }
            tokio::select! {
                changed = states.changed() => if changed.is_err() {
                    return;
                },
                _ = autostart.blocked_changed.notified() => {}
                _ = autostart.look_again.notified() => {}
            }
        }
    });
}

/// The shell tells the page, through `host_state`, when what blocks a host changes.
fn watch_blocked(app: &AppHandle) {
    let last = Mutex::new(None::<Blocked>);
    let handle = app.clone();
    app.listen_any(ratspeak_shell::HOST_STATE_EVENT, move |_| {
        let (Some(shell), Some(autostart)) =
            (handle.try_state::<Shell>(), handle.try_state::<Autostart>())
        else {
            return;
        };
        let blocked = shell.blocked();
        let mut last = last.lock().unwrap_or_else(|e| e.into_inner());
        if *last != blocked {
            *last = blocked;
            autostart.blocked_changed.notify_one();
        }
    });
}

async fn try_start(app: &AppHandle, states: &mut tokio::sync::watch::Receiver<HostState>) {
    if !enabled(app) || standing_down(app) {
        set_phase(app, Phase::Idle);
        if let Some(autostart) = app.try_state::<Autostart>() {
            tokio::select! {
                _ = states.changed() => {}
                _ = autostart.look_again.notified() => {}
            }
        }
        return;
    }
    if !ratspeak_shell::agreement::core_accepted() {
        await_setup(app, states).await;
        return;
    }
    // A person's off holds until Turn on, as on the phones.
    if turned_off(app) {
        set_phase(app, Phase::TurnedOff);
        if let Some(autostart) = app.try_state::<Autostart>() {
            tokio::select! {
                _ = states.changed() => {}
                _ = tokio::time::sleep(SPACING) => {}
                _ = autostart.look_again.notified() => {}
            }
        }
        return;
    }
    let allowed = app.try_state::<Autostart>().is_some_and(|autostart| {
        autostart
            .budget
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .allows(Instant::now())
    });
    let launched = allowed
        && tauri::async_runtime::spawn_blocking(|| {
            if crate::network_app::running() {
                return Ok(false);
            }
            crate::network_app::launch_background().map(|()| true)
        })
        .await
        .unwrap_or(Ok(false))
        .map_err(|error: ShellError| {
            tracing::warn!(code = error.code, "Ratspeak Core did not start");
            if error.code == "not_found" {
                set_phase(app, Phase::NotInstalled);
            }
        })
        .unwrap_or(false);
    if !launched {
        if matches!(current_phase(app), Phase::NotInstalled) {
            // Installed since? Look again in a minute, or as the window comes back.
            let Some(autostart) = app.try_state::<Autostart>() else {
                return;
            };
            tokio::select! {
                _ = states.changed() => {}
                _ = tokio::time::sleep(SPACING) => {}
                _ = autostart.look_again.notified() => {}
            }
        } else {
            set_phase(app, Phase::GaveUp);
            let _ = states.changed().await;
        }
        return;
    }
    if let Some(autostart) = app.try_state::<Autostart>() {
        autostart
            .budget
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .record(Instant::now());
    }
    set_phase(app, Phase::Launching);
    let arrived = tokio::time::timeout(ARRIVAL, async {
        while !states.borrow().is_attached() {
            if states.changed().await.is_err() {
                return;
            }
        }
    })
    .await;
    set_phase(
        app,
        if arrived.is_ok() {
            Phase::Idle
        } else {
            Phase::GaveUp
        },
    );
}

/// Before Ratspeak Core's own agreement: open its window on it once, then
/// wait for Agree, a minute, or the window's return.
async fn await_setup(app: &AppHandle, states: &mut tokio::sync::watch::Receiver<HostState>) {
    let Some(autostart) = app.try_state::<Autostart>() else {
        return;
    };
    let first = !autostart.setup_opened.swap(true, Ordering::SeqCst);
    if first {
        let opened = tauri::async_runtime::spawn_blocking(crate::network_app::launch_for_setup)
            .await
            .unwrap_or_else(|_| Err(ShellError::internal("Could not open Ratspeak Core")));
        if let Err(error) = opened {
            // Not installed after all: look for it as before, and open it once it is.
            autostart.setup_opened.store(false, Ordering::SeqCst);
            tracing::warn!(code = error.code, "Ratspeak Core's setup did not open");
            set_phase(
                app,
                if error.code == "not_found" {
                    Phase::NotInstalled
                } else {
                    Phase::Setup
                },
            );
        } else {
            set_phase(app, Phase::Setup);
        }
    } else {
        set_phase(app, Phase::Setup);
    }
    tokio::select! {
        _ = states.changed() => {}
        _ = tokio::time::sleep(SPACING) => {}
        _ = autostart.look_again.notified() => {}
    }
}

pub(crate) fn current_phase(app: &AppHandle) -> Phase {
    app.try_state::<Autostart>()
        .map(|autostart| *autostart.phase.lock().unwrap_or_else(|e| e.into_inner()))
        .unwrap_or_default()
}

#[tauri::command]
pub async fn network_autostart_state(app: AppHandle) -> Result<Value, ShellError> {
    Ok(reply(&app))
}

/// The window came back while Ratspeak Core was missing: look for it now.
#[tauri::command]
pub fn network_autostart_retry(app: AppHandle) {
    if let Some(autostart) = app.try_state::<Autostart>() {
        autostart.look_again.notify_one();
    }
}

#[tauri::command]
pub async fn set_network_autostart(app: AppHandle, enabled: bool) -> Result<Value, ShellError> {
    preferences::set(&app, KEY, json!(enabled))
        .map_err(|error| ShellError::internal(format!("Could not save the setting: {error}")))?;
    user_opened(&app);
    if enabled {
        if let Some(autostart) = app.try_state::<Autostart>() {
            autostart.look_again.notify_one();
        }
    } else {
        set_phase(&app, Phase::Idle);
    }
    let reply = reply(&app);
    let _ = app.emit(EVENT, reply.clone());
    Ok(reply)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_is_on_unless_turned_off() {
        assert!(enabled_value(&Value::Null));
        assert!(enabled_value(&json!(true)));
        assert!(!enabled_value(&json!(false)));
        assert!(enabled_value(&json!("garbage")));
    }

    #[test]
    fn a_turn_off_reaches_the_quiet_start_which_reports_it() {
        // The shell says `stopped` while Core's off marker stands; the quiet
        // start must still look, or the gate never says Core is off.
        assert!(startable_when(&HostState::Absent, None));
        assert!(startable_when(&HostState::Absent, Some(Blocked::Stopped)));
        for blocked in [
            Blocked::ProfileInUse,
            Blocked::NewerDatabase,
            Blocked::Adopting,
        ] {
            assert!(
                !startable_when(&HostState::Absent, Some(blocked)),
                "{blocked:?}"
            );
        }
        assert!(!startable_when(&HostState::Connecting, None));
    }

    #[test]
    fn starts_are_spaced_and_capped() {
        let start = Instant::now();
        let mut budget = Budget::default();
        assert!(budget.allows(start));
        budget.record(start);
        assert!(!budget.allows(start + Duration::from_secs(59)));
        assert!(budget.allows(start + SPACING));
        budget.record(start + SPACING);
        budget.record(start + SPACING * 2);
        assert!(!budget.allows(start + SPACING * 3), "three in ten minutes");
        assert!(budget.allows(start + WINDOW + Duration::from_secs(1)));
    }

    #[test]
    fn phases_name_what_the_gate_shows() {
        let names: Vec<_> = [
            Phase::Idle,
            Phase::Launching,
            Phase::NotInstalled,
            Phase::Setup,
            Phase::GaveUp,
            Phase::TurnedOff,
        ]
        .iter()
        .map(|phase| phase.name())
        .collect();
        assert_eq!(
            names,
            [
                "idle",
                "launching",
                "not_installed",
                "setup",
                "gave_up",
                "off"
            ]
        );
    }
}
