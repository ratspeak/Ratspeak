//! Settings › Shut down (not iOS): Ratspeak Core stops for every app, then
//! Ratspeak closes. A host that does not go keeps Ratspeak open and says so.
//! Settings › Quit Ratspeak (desktop) closes only this app.

use std::path::Path;
use std::time::Duration;

use ratspeak_ipc_client::{Endpoint, HostState};
use ratspeak_shell::{Shell, ShellError};
use tauri::{AppHandle, Manager};
use tokio::sync::watch;

const REASON: &str = "shut_down";
/// The host stops its network and saves within this.
const DEADLINE: Duration = Duration::from_secs(15);
const POLL: Duration = Duration::from_millis(200);

/// Whether a host still runs: its profile's lock, an unreadable one counting
/// as held. A hand-off's host (Android's Ratspeak Core) keeps its lock in its
/// own app's data, so there the link is all there is to go by.
#[cfg_attr(not(unix), allow(unused_variables))]
fn host_alive(endpoint: &Endpoint, data_root: &Path, state: &HostState) -> bool {
    match endpoint {
        #[cfg(unix)]
        Endpoint::Handoff => !matches!(state, HostState::Absent | HostState::Connecting),
        _ => ratspeak_ipc_client::host_running(data_root).unwrap_or(true),
    }
}

/// Gone once the profile's lock is free, or a hand-off's link has dropped; a
/// state change wakes at once, so a link that reconnects is still seen dropping.
async fn released(
    endpoint: &Endpoint,
    data_root: &Path,
    mut states: watch::Receiver<HostState>,
    deadline: Duration,
) -> bool {
    tokio::time::timeout(deadline, async {
        loop {
            let alive = host_alive(endpoint, data_root, &states.borrow_and_update());
            if !alive {
                return;
            }
            if let Ok(Err(_)) = tokio::time::timeout(POLL, states.changed()).await {
                tokio::time::sleep(POLL).await;
            }
        }
    })
    .await
    .is_ok()
}

#[tauri::command]
pub async fn shut_down_app(app: AppHandle) -> Result<(), ShellError> {
    let shell = app.state::<Shell>();
    let data_root = shell.data_root().to_path_buf();
    let endpoint = shell.link.endpoint().clone();
    let states = shell.link.subscribe_state();
    let alive = || host_alive(&endpoint, &data_root, &shell.link.state());
    #[cfg(not(target_os = "android"))]
    crate::network_autostart::stand_down(&app, true);
    if alive() {
        let asked = match shell.link.state() {
            HostState::Absent | HostState::Connecting => Err(ShellError::new(
                "host_unavailable",
                "Ratspeak Core isn't answering. Quit it from its own menu.",
            )),
            _ => shell
                .link
                .shutdown_host(REASON)
                .await
                .map_err(ShellError::from),
        };
        let stopped = match asked {
            Ok(()) => released(&endpoint, &data_root, states, DEADLINE).await,
            Err(error) if !alive() => {
                tracing::debug!(code = %error.code, "host went before the stop was asked");
                true
            }
            Err(error) => {
                #[cfg(not(target_os = "android"))]
                crate::network_autostart::stand_down(&app, false);
                return Err(error);
            }
        };
        if !stopped {
            #[cfg(not(target_os = "android"))]
            crate::network_autostart::stand_down(&app, false);
            return Err(ShellError::new(
                "timed_out",
                "Ratspeak Core didn't stop. Quit it from its own menu.",
            ));
        }
    }
    tracing::info!("Ratspeak Core stopped; closing");
    #[cfg(target_os = "android")]
    crate::android_native::finish_and_exit();
    #[cfg(not(target_os = "android"))]
    app.exit(0);
    Ok(())
}

/// The network keeps running for the other apps; alerts stop until Ratspeak opens again.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
pub fn quit_app(app: AppHandle) {
    tracing::info!("quitting; Ratspeak Core keeps running");
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn profile(name: &str) -> std::path::PathBuf {
        let root =
            std::env::temp_dir().join(format!("ratspeak-shut-down-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn hold(root: &Path) -> std::fs::File {
        // The lock a host holds while it owns the profile (`ratspeak_ipc::OWNER_LOCK_FILE`).
        let lock = std::fs::File::create(root.join(".ratspeak-host.lock")).unwrap();
        lock.lock().unwrap();
        lock
    }

    fn starting() -> HostState {
        HostState::Starting {
            host_version: "1.0.0".into(),
        }
    }

    #[tokio::test]
    async fn ratspeak_closes_only_once_the_host_lets_the_profile_go() {
        let root = profile("released");
        let socket = Endpoint::for_data_root(&root);
        let (_states, link) = watch::channel(HostState::Absent);
        assert!(
            !host_alive(&socket, &root, &starting()),
            "no host has run here"
        );
        let lock = hold(&root);
        assert!(host_alive(&socket, &root, &HostState::Absent));
        let releaser = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            drop(lock);
        });
        assert!(released(&socket, &root, link, Duration::from_secs(5)).await);
        releaser.join().unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn a_host_that_keeps_running_keeps_ratspeak_open() {
        let root = profile("held");
        let socket = Endpoint::for_data_root(&root);
        let (_states, link) = watch::channel(HostState::Absent);
        let _lock = hold(&root);
        assert!(!released(&socket, &root, link, Duration::from_millis(500)).await);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_hand_off_host_runs_while_its_link_is_up_and_goes_when_it_drops() {
        // Android's Ratspeak Core locks its own package's profile, never this one.
        let root = profile("handoff");
        assert!(host_alive(&Endpoint::Handoff, &root, &starting()));
        assert!(!host_alive(&Endpoint::Handoff, &root, &HostState::Absent));
        assert!(!host_alive(
            &Endpoint::Handoff,
            &root,
            &HostState::Connecting
        ));
        let (states, link) = watch::channel(starting());
        let dropper = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(300)).await;
            states.send_replace(HostState::Connecting);
            // The link retries 250 ms after a close; a host back by then is a new one.
            tokio::time::sleep(Duration::from_millis(250)).await;
            states.send_replace(starting());
            states
        });
        assert!(released(&Endpoint::Handoff, &root, link, Duration::from_secs(5)).await);
        drop(dropper.await.unwrap());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_hand_off_host_that_stays_keeps_ratspeak_open() {
        let root = profile("handoff-held");
        let (_states, link) = watch::channel(starting());
        assert!(!released(&Endpoint::Handoff, &root, link, Duration::from_millis(500)).await);
        std::fs::remove_dir_all(root).unwrap();
    }
}
