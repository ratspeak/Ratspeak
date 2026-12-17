//! Start at login: Ratspeak opens in the background at sign-in, with
//! no window, so messages and calls arrive without opening it. On by default
//! from an installed copy's first launch; `ratspeak_shell::autostart`
//! registers it on each platform.

use std::path::Path;

use ratspeak_shell::autostart::{
    self, serves_default_profile, Autostart, FirstLaunch, LoginLaunch,
};
use ratspeak_shell::ShellError;
use serde_json::{json, Value};

const LOGIN: LoginLaunch = LoginLaunch {
    agent_plist: "org.ratspeak.desktop.app.plist",
    name: crate::PRODUCT_NAME,
    id: ratspeak_shell::DATA_IDENTIFIER,
};

/// Serializes switching, the first-launch default included.
static SWITCH: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// A `RATSPEAK_DATA_DIR` profile offers no switch: a login launch would not
/// carry the variable and would attach to the default profile.
async fn state() -> Autostart {
    if !serves_default_profile() {
        return Autostart::Unsupported;
    }
    tauri::async_runtime::spawn_blocking(|| LOGIN.state())
        .await
        .unwrap_or(Autostart::Unsupported)
}

async fn set(on: bool) -> Result<Autostart, ShellError> {
    if !serves_default_profile() {
        return Ok(Autostart::Unsupported);
    }
    tauri::async_runtime::spawn_blocking(move || LOGIN.set(on))
        .await
        .map_err(|error| ShellError::internal(error.to_string()))?
}

/// At each launch: an entry an update or a move left naming another copy
/// starts this one (Windows, Linux).
pub async fn refresh() {
    let _switch = SWITCH.lock().await;
    if serves_default_profile() {
        let _ = tauri::async_runtime::spawn_blocking(|| LOGIN.refresh()).await;
    }
}

/// On a launch the user started: a login launch finds it decided.
pub async fn apply_default(marker: &Path) {
    let _switch = SWITCH.lock().await;
    match autostart::first_launch(marker.exists(), state().await) {
        FirstLaunch::Skip => return,
        FirstLaunch::Record => {}
        FirstLaunch::Enable => {
            if let Err(error) = set(true).await {
                tracing::warn!(code = error.code, "start at login default failed");
                return;
            }
        }
    }
    autostart::record_default(marker);
}

fn reply(state: Autostart) -> Value {
    json!({ "state": state.as_str() })
}

/// Waits out a switch in progress, the first-launch default included, so it
/// never reports the state from before it.
#[tauri::command]
pub async fn login_item_state() -> Result<Value, ShellError> {
    let _switch = SWITCH.lock().await;
    Ok(reply(state().await))
}

#[tauri::command]
pub async fn set_login_item(enabled: bool) -> Result<Value, ShellError> {
    let _switch = SWITCH.lock().await;
    let state = match (enabled, state().await) {
        (true, Autostart::Off) | (false, Autostart::On) => set(enabled).await?,
        (_, unchanged) => unchanged,
    };
    Ok(reply(state))
}

/// Where the user allows a login item the system turned off.
#[tauri::command]
pub async fn open_login_items() -> Result<Value, ShellError> {
    autostart::open_settings();
    Ok(json!({ "ok": true }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn packaged(path: &str) -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join(path)
    }

    fn config(name: &str) -> Value {
        serde_json::from_slice(&std::fs::read(packaged(name)).unwrap()).unwrap()
    }

    fn agent(path: &str) -> plist::Dictionary {
        plist::Value::from_file(packaged(path))
            .unwrap()
            .into_dictionary()
            .unwrap()
    }

    #[test]
    fn launchd_starts_ratspeak_at_login_without_keeping_it_alive() {
        let (config_file, folder) = ("tauri.conf.json", "macos");
        let identifier = config(config_file)["identifier"]
            .as_str()
            .unwrap()
            .to_owned();
        let agent = agent(&format!("{folder}/{}", LOGIN.agent_plist));
        assert_eq!(
            agent["Label"].as_string(),
            Some(format!("{identifier}.app").as_str())
        );
        let program = concat!("Contents/MacOS/", env!("CARGO_PKG_NAME"));
        assert_eq!(agent["BundleProgram"].as_string(), Some(program));
        let args: Vec<&str> = agent["ProgramArguments"]
            .as_array()
            .unwrap()
            .iter()
            .map(|arg| arg.as_string().unwrap())
            .collect();
        assert_eq!(args, [env!("CARGO_PKG_NAME"), autostart::LOGIN_ARG]);
        assert_eq!(agent["RunAtLoad"].as_boolean(), Some(true));
        // A quit stays quit.
        assert!(agent.get("KeepAlive").is_none());
        assert_eq!(agent["LimitLoadToSessionType"].as_string(), Some("Aqua"));
        assert_eq!(LOGIN.id, identifier);
        assert_eq!(LOGIN.name, crate::PRODUCT_NAME);
        assert_eq!(config(config_file)["productName"], crate::PRODUCT_NAME);
        let associated = agent["AssociatedBundleIdentifiers"].as_array().unwrap();
        assert_eq!(associated.len(), 1);
        assert_eq!(associated[0].as_string(), Some(identifier.as_str()));
        // The bundle carries it where SMAppService looks for it.
        let files = config("tauri.macos.conf.json")["bundle"]["macOS"]["files"]
            .as_object()
            .unwrap()
            .clone();
        assert_eq!(
            files[&format!("Library/LaunchAgents/{}", LOGIN.agent_plist)],
            format!("{folder}/{}", LOGIN.agent_plist)
        );
    }

    /// The messenger keeps Ratspeak 1.x's identity, so its app folder is the host's
    /// profile, and `ratspeak://` and `lxm://` links open it.
    #[test]
    fn the_messenger_is_production_ratspeak_and_its_folder_is_the_hosts_profile() {
        let stable = config("tauri.conf.json");
        assert_eq!(stable["identifier"], ratspeak_shell::DATA_IDENTIFIER);
        assert_eq!(stable["productName"], crate::PRODUCT_NAME);
        assert_eq!(
            config("tauri.macos.conf.json")["plugins"]["deep-link"]["desktop"]["schemes"],
            serde_json::json!(["ratspeak", "lxm"])
        );
    }
}
