//! Continue anyway: Ratspeak open while Ratspeak Core is off, on an offline
//! host that serves storage alone; sends wait in its outbox until Ratspeak
//! Core is on. The gate offers it where the platform's probe passes
//! (`offline_possible` on the host state), the choice holds across launches,
//! and the first ready full host clears it. While the offline host serves,
//! the host state says why Ratspeak Core is off (`core_off`) and how to turn
//! it on (`core_off_action`) for the page's banner.

use ratspeak_ipc_client::HostState;
use ratspeak_shell::{Shell, ShellError};
use serde_json::Value;

/// In this app's `preferences.json`.
pub(crate) const CONTINUE: &str = "core_off_continue";

/// Why Ratspeak Core is off, as the banner says it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Off {
    /// Stopped, turned off, shut down, or not started on purpose.
    Stopped,
    /// iPhone: another VPN took the one slot.
    #[cfg_attr(not(any(target_os = "ios", test)), allow(dead_code))]
    VpnTaken,
    /// It could not start.
    Failed,
}

impl Off {
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Stopped => "off",
            Self::VpnTaken => "vpn_taken",
            Self::Failed => "failed",
        }
    }
}

/// The banner's action.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Action {
    #[cfg_attr(target_os = "ios", allow(dead_code))]
    TurnOn,
    /// iPhone: only Ratspeak Core starts its VPN.
    #[cfg_attr(not(any(target_os = "ios", test)), allow(dead_code))]
    OpenCore,
}

impl Action {
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::TurnOn => "turn_on",
            Self::OpenCore => "open_core",
        }
    }
}

pub(crate) fn chosen(preferences: &Value) -> bool {
    preferences[CONTINUE].as_bool() == Some(true)
}

/// A full host serves: Ratspeak Core is on, so being off asks again.
pub(crate) fn clears_choice(state: &HostState) -> bool {
    matches!(state, HostState::Ready { offline: false, .. })
}

/// The host state's extras for the page: whether the gate offers the line,
/// and, for the banner the offline host's ready state brings, why Core is off
/// and how to turn it on. The page reads each only in its own state, so the
/// shell's states never wait on this app's reading of the platform.
pub(crate) fn extras(
    offline_possible: bool,
    off: Option<Off>,
    action: Action,
) -> [(&'static str, Option<Value>); 3] {
    [
        ("offline_possible", Some(offline_possible.into())),
        ("core_off", off.map(|off| off.name().into())),
        ("core_off_action", off.map(|_| action.name().into())),
    ]
}

/// Tell the page, through the shell's host state.
pub(crate) fn publish(shell: &Shell, offline_possible: bool, off: Option<Off>, action: Action) {
    static SAID: std::sync::Mutex<Option<(bool, Option<Off>)>> = std::sync::Mutex::new(None);
    let mut said = SAID.lock().unwrap_or_else(|error| error.into_inner());
    if *said != Some((offline_possible, off)) {
        *said = Some((offline_possible, off));
        tracing::info!(
            offline_possible,
            off = off.map_or("none", Off::name),
            "Continue anyway"
        );
    }
    drop(said);
    for (key, field) in extras(offline_possible, off, action) {
        shell.set_state_extra(key, field);
    }
}

/// Whether Continue anyway stands: Core is off, and either the offline host
/// already serves (it holds the lock its own probe asks about, so asking again
/// would read busy and end it) or the probe says one could.
#[cfg_attr(
    not(any(target_os = "android", target_os = "ios", test)),
    allow(dead_code)
)]
pub(crate) fn possible(core_off: bool, offline_now: bool, probe: impl FnOnce() -> bool) -> bool {
    core_off && (offline_now || probe())
}

/// What the page calls: Continue anyway, and the banner's Turn on.
#[tauri::command]
pub(crate) async fn host_continue_offline(app: tauri::AppHandle) -> Result<(), ShellError> {
    ratspeak_shell::preferences::write(&app, CONTINUE, true.into())?;
    platform::continue_offline(&app).await
}

#[tauri::command]
pub(crate) async fn core_turn_on(app: tauri::AppHandle) -> Result<(), ShellError> {
    platform::turn_on(&app).await
}

#[cfg(target_os = "android")]
pub(crate) use crate::android_client::core_off as platform;
#[cfg(target_os = "ios")]
pub(crate) use crate::ios_client::core_off as platform;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub(crate) use desktop as platform;

/// Desktop: Ratspeak launches Core's installed host with `--offline` and
/// attaches as usual; Turn on clears the off marker and opens Core, whose
/// full host asks the offline one to yield.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub(crate) mod desktop {
    use std::time::{Duration, Instant};

    use ratspeak_ipc_client::HostState;
    use ratspeak_shell::{Shell, ShellError};
    use tauri::{AppHandle, Manager};

    use super::*;
    use crate::network_autostart::{self, Phase};

    /// How often the gate's probe runs while no host serves and the window shows.
    const PROBE_EVERY: Duration = Duration::from_secs(5);
    /// The same with the window hidden: showing it probes at once.
    const PROBE_HIDDEN: Duration = Duration::from_secs(300);
    /// A remembered choice relaunches the offline host no faster than this.
    const RELAUNCH: Duration = Duration::from_secs(30);

    /// The gate a person sees with no quiet start coming: it gave up, it is
    /// turned off, or the person turned it off.
    pub(crate) fn gate_settled(phase: Phase, autostart_on: bool, turned_off: bool) -> bool {
        turned_off
            || matches!(phase, Phase::GaveUp | Phase::TurnedOff)
            || (!autostart_on && matches!(phase, Phase::Idle))
    }

    /// Why Core is off, for the banner.
    pub(crate) fn off(turned_off: bool, autostart_on: bool) -> Off {
        if turned_off || !autostart_on {
            Off::Stopped
        } else {
            Off::Failed
        }
    }

    pub(crate) fn install(app: &AppHandle) {
        if !ratspeak_shell::autostart::serves_default_profile() {
            return;
        }
        let shown = std::sync::Arc::new(tokio::sync::Notify::new());
        {
            let shown = std::sync::Arc::clone(&shown);
            ratspeak_shell::on_visibility(app, move |_, visible| {
                if visible {
                    shown.notify_one();
                }
            });
        }
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let Some(shell) = app.try_state::<Shell>() else {
                return;
            };
            let mut states = shell.link.subscribe_state();
            let mut launched: Option<Instant> = None;
            loop {
                let state = states.borrow_and_update().clone();
                let root = shell.data_root().to_path_buf();
                let off = off(
                    network_autostart::turned_off(&app),
                    network_autostart::enabled(&app),
                );
                if clears_choice(&state) {
                    if chosen(&ratspeak_shell::preferences::read(&app)) {
                        let _ = ratspeak_shell::preferences::write(&app, CONTINUE, false.into());
                    }
                    publish(&shell, false, Some(off), Action::TurnOn);
                } else if state.is_attached() {
                    publish(&shell, false, Some(off), Action::TurnOn);
                } else if matches!(state, HostState::Absent)
                    && gate_settled(
                        network_autostart::current_phase(&app),
                        network_autostart::enabled(&app),
                        network_autostart::turned_off(&app),
                    )
                {
                    let probe = root.clone();
                    let possible = tauri::async_runtime::spawn_blocking(move || {
                        crate::network_app::offline_possible(&probe)
                    })
                    .await
                    .unwrap_or(false);
                    publish(&shell, possible, Some(off), Action::TurnOn);
                    let again = launched.is_none_or(|at| at.elapsed() >= RELAUNCH);
                    if possible && again && chosen(&ratspeak_shell::preferences::read(&app)) {
                        launched = Some(Instant::now());
                        start(&root).await;
                    }
                } else {
                    publish(&shell, false, Some(off), Action::TurnOn);
                }
                // While a host serves, nothing here changes until the link does.
                let every = if state.is_attached() {
                    None
                } else if shell.link.is_visible() {
                    Some(PROBE_EVERY)
                } else {
                    Some(PROBE_HIDDEN)
                };
                let changed = async {
                    tokio::select! {
                        _ = states.changed() => {}
                        _ = shown.notified() => {}
                    }
                };
                match every {
                    None => changed.await,
                    Some(every) => {
                        let _ = tokio::time::timeout(every, changed).await;
                    }
                }
            }
        });
    }

    async fn start(root: &std::path::Path) {
        let root = root.to_path_buf();
        let started =
            tauri::async_runtime::spawn_blocking(move || crate::network_app::launch_offline(&root))
                .await
                .unwrap_or_else(|_| Err(ShellError::internal("Could not start Ratspeak Core")));
        if let Err(error) = started {
            tracing::warn!(code = error.code, "the offline host did not start");
        }
    }

    pub(crate) async fn continue_offline(app: &AppHandle) -> Result<(), ShellError> {
        let shell = app
            .try_state::<Shell>()
            .ok_or_else(|| ShellError::internal("Ratspeak is still starting"))?;
        let root = shell.data_root().to_path_buf();
        tauri::async_runtime::spawn_blocking(move || crate::network_app::launch_offline(&root))
            .await
            .map_err(|_| ShellError::internal("Could not start Ratspeak Core"))?
    }

    pub(crate) async fn turn_on(app: &AppHandle) -> Result<(), ShellError> {
        if let Some(shell) = app.try_state::<Shell>() {
            ratspeak_ipc_client::owner::clear_turned_off(shell.data_root()).map_err(|error| {
                ShellError::internal(format!("Could not turn on Ratspeak Core: {error}"))
            })?;
        }
        network_autostart::user_opened(app);
        tauri::async_runtime::spawn_blocking(crate::network_app::launch_background)
            .await
            .map_err(|_| ShellError::internal("Could not open Ratspeak Core"))?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ratspeak_ipc_client::IdentityState;
    use serde_json::json;

    fn ready(offline: bool) -> HostState {
        HostState::Ready {
            host_version: "1.0.0".into(),
            identity: IdentityState {
                locked: false,
                active: Some("ab".into()),
            },
            offline,
        }
    }

    #[test]
    fn the_host_state_carries_the_line_and_the_banner() {
        let gate = extras(true, None, Action::TurnOn);
        assert_eq!(gate[0], ("offline_possible", Some(json!(true))));
        assert_eq!(gate[1], ("core_off", None));
        assert_eq!(gate[2], ("core_off_action", None));
        assert_eq!(extras(false, None, Action::TurnOn)[0].1, Some(json!(false)));
        let banner = extras(false, Some(Off::VpnTaken), Action::OpenCore);
        assert_eq!(banner[1], ("core_off", Some(json!("vpn_taken"))));
        assert_eq!(banner[2], ("core_off_action", Some(json!("open_core"))));
    }

    #[test]
    fn an_offline_host_that_serves_is_not_probed_away() {
        assert!(possible(true, true, || panic!("not asked while it serves")));
        assert!(possible(true, false, || true));
        assert!(!possible(true, false, || false));
        assert!(!possible(false, true, || true), "Core on ends it");
    }

    #[test]
    fn only_a_ready_full_host_clears_the_choice() {
        assert!(clears_choice(&ready(false)));
        assert!(!clears_choice(&ready(true)));
        assert!(!clears_choice(&HostState::Absent));
        assert!(!clears_choice(&HostState::Connecting));
        assert!(chosen(&json!({ CONTINUE: true })));
        assert!(!chosen(&json!({ CONTINUE: false })));
        assert!(!chosen(&json!({})));
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    #[test]
    fn desktop_offers_the_line_only_once_no_quiet_start_is_coming() {
        use crate::network_autostart::Phase;
        assert!(desktop::gate_settled(Phase::GaveUp, true, false));
        assert!(desktop::gate_settled(Phase::TurnedOff, true, false));
        assert!(desktop::gate_settled(Phase::Idle, false, false));
        // Turned off is settled whatever the quiet start last said.
        assert!(desktop::gate_settled(Phase::Idle, true, true));
        for phase in [
            Phase::Idle,
            Phase::Launching,
            Phase::NotInstalled,
            Phase::Setup,
        ] {
            assert!(!desktop::gate_settled(phase, true, false), "{phase:?}");
        }
        assert!(!desktop::gate_settled(Phase::NotInstalled, false, false));
        assert_eq!(desktop::off(true, true), Off::Stopped);
        assert_eq!(desktop::off(false, false), Off::Stopped);
        assert_eq!(desktop::off(false, true), Off::Failed);
    }

    #[test]
    fn names_are_the_pages() {
        assert_eq!(
            [Off::Stopped, Off::VpnTaken, Off::Failed].map(Off::name),
            ["off", "vpn_taken", "failed"]
        );
        assert_eq!(
            [Action::TurnOn, Action::OpenCore].map(Action::name),
            ["turn_on", "open_core"]
        );
    }
}
