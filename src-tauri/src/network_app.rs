//! Opens Ratspeak Core, the companion app that owns the host, identities
//! and network settings, in a window or, for the quiet start, with none.
//! The messenger never starts the host itself.

#[cfg(target_os = "macos")]
use std::ffi::OsString;
#[cfg(not(target_os = "macos"))]
use std::path::Path;
use std::path::PathBuf;
use std::process::{Command, Stdio};

use ratspeak_shell::ShellError;

/// Development override: an executable, or on macOS an `.app` bundle.
const OVERRIDE_VAR: &str = "RATSPEAK_CORE_APP";
#[cfg(target_os = "macos")]
const BUNDLE_ID: &str = "org.ratspeak.core";
pub(crate) const APP_NAME: &str = "Ratspeak Core";
#[cfg(not(target_os = "macos"))]
const BINARY: &str = "ratspeak-core";
/// Ratspeak Core's publisher, under which its Windows installer records it.
#[cfg_attr(not(windows), allow(dead_code))]
const PUBLISHER: &str = "Ratspeak LLC";

#[tauri::command]
pub(crate) async fn open_network_app(app: tauri::AppHandle) -> Result<(), ShellError> {
    crate::network_autostart::user_opened(&app);
    let override_path = override_path();
    tauri::async_runtime::spawn_blocking(move || launch(override_path, false))
        .await
        .map_err(|_| ShellError::internal(format!("Could not open {APP_NAME}")))?
}

/// The quiet start: Ratspeak Core in the menu bar or tray, with no window.
pub(crate) fn launch_background() -> Result<(), ShellError> {
    launch(override_path(), true)
}

/// Ratspeak Core's window, brought forward on its first-run agreement.
pub(crate) fn launch_for_setup() -> Result<(), ShellError> {
    launch(override_path(), false)
}

fn override_path() -> Option<PathBuf> {
    std::env::var_os(OVERRIDE_VAR)
        .filter(|path| !path.is_empty())
        .map(PathBuf::from)
}

fn launch(override_path: Option<PathBuf>, background: bool) -> Result<(), ShellError> {
    match override_path {
        #[cfg(target_os = "macos")]
        Some(bundle)
            if bundle
                .extension()
                .is_some_and(|extension| extension == "app") =>
        {
            open(&open_args(bundle.into_os_string(), None, background))
        }
        Some(executable) => {
            let mut command = Command::new(executable);
            if background {
                command.arg(ratspeak_shell::autostart::BACKGROUND_ARG);
            }
            spawn_detached(command)
        }
        None => launch_installed(background),
    }
}

/// `open` arguments for the bundle (`flag` names how `target` is given); a
/// quiet start keeps it from the front and asks it for no window.
#[cfg(target_os = "macos")]
fn open_args(target: OsString, flag: Option<&str>, background: bool) -> Vec<OsString> {
    let mut args: Vec<OsString> = Vec::new();
    if background {
        args.push("-g".into());
    }
    if let Some(flag) = flag {
        args.push(flag.into());
    }
    args.push(target);
    if background {
        args.push("--args".into());
        args.push(ratspeak_shell::autostart::BACKGROUND_ARG.into());
    }
    args
}

/// LaunchServices finds the bundle wherever it is installed; the name covers
/// a copy it has not registered yet.
#[cfg(target_os = "macos")]
fn launch_installed(background: bool) -> Result<(), ShellError> {
    open(&open_args(BUNDLE_ID.into(), Some("-b"), background))
        .or_else(|_| open(&open_args(APP_NAME.into(), Some("-a"), background)))
}

/// Whether this user's Ratspeak Core is running. A running menu-bar app that
/// LaunchServices opens again shows its window, so the quiet start skips it;
/// with it running and no host answering, someone stopped the network there.
#[cfg(target_os = "macos")]
pub(crate) fn running() -> bool {
    // SAFETY: getuid has no preconditions and cannot fail.
    let uid = unsafe { libc::getuid() }.to_string();
    Command::new("/usr/bin/pgrep")
        .args(["-x", "-u", &uid, "ratspeak-core"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| status.success())
}

/// A second start of a running copy with the background flag changes nothing.
#[cfg(not(target_os = "macos"))]
pub(crate) fn running() -> bool {
    false
}

/// The Linux packages put both apps in `/usr/bin`; Windows installs each on its
/// own and records where (App Paths, then the installer's key); PATH covers the
/// rest, Ratspeak Core's AppImage included once it is on PATH.
#[cfg(not(target_os = "macos"))]
fn launch_installed(background: bool) -> Result<(), ShellError> {
    let executable = format!("{BINARY}{}", std::env::consts::EXE_SUFFIX);
    let installed = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(installed_beside))
        .filter(|path| path.is_file())
        .or_else(|| ratspeak_shell::installed::registered(&executable, PUBLISHER, APP_NAME));
    let mut command = Command::new(installed.unwrap_or_else(|| PathBuf::from(BINARY)));
    if background {
        command.arg(ratspeak_shell::autostart::BACKGROUND_ARG);
    }
    spawn_detached(command)
}

#[cfg(not(target_os = "macos"))]
fn installed_beside(directory: &Path) -> PathBuf {
    directory.join(format!("{BINARY}{}", std::env::consts::EXE_SUFFIX))
}

/// `open` exits once LaunchServices has launched or activated the app, and
/// fails when it finds none.
#[cfg(target_os = "macos")]
fn open(args: &[OsString]) -> Result<(), ShellError> {
    let status = Command::new("/usr/bin/open")
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(launch_error)?;
    if status.success() {
        Ok(())
    } else {
        Err(not_installed())
    }
}

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Detached so it outlives this process; a waiter thread reaps it on exit.
fn spawn_detached(mut command: Command) -> Result<(), ShellError> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // A console with no window, not DETACHED_PROCESS, which voids it: a
        // console program it starts would open a window of its own.
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        command.creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP);
    }
    let mut child = command.spawn().map_err(launch_error)?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

/// The arguments Ratspeak gives Core's installed host for Continue anyway:
/// storage alone, no adoption, no agreement argument.
pub(crate) fn offline_args(data_root: &std::path::Path, probe: bool) -> Vec<std::ffi::OsString> {
    let mut args: Vec<std::ffi::OsString> = vec![
        "--data-dir".into(),
        data_root.as_os_str().to_owned(),
        "--offline".into(),
    ];
    if probe {
        args.push("--probe".into());
    }
    args
}

/// `ratspeakd` of the installed Ratspeak Core: its helper's on macOS, beside
/// its app elsewhere. Ratspeak runs it and never links it.
pub(crate) fn host_binary() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    let host = core_bundle().map(|bundle| helper_app(&bundle).join("Contents/MacOS/ratspeakd"));
    #[cfg(not(target_os = "macos"))]
    let host = {
        let executable = format!("{BINARY}{}", std::env::consts::EXE_SUFFIX);
        override_path()
            .or_else(|| {
                std::env::current_exe()
                    .ok()
                    .and_then(|exe| exe.parent().map(installed_beside))
                    .filter(|path| path.is_file())
            })
            .or_else(|| ratspeak_shell::installed::registered(&executable, PUBLISHER, APP_NAME))
            .and_then(|core| {
                core.parent()
                    .map(|dir| dir.join(format!("ratspeakd{}", std::env::consts::EXE_SUFFIX)))
            })
    };
    host.filter(|path| path.is_file())
}

/// `Ratspeak Core Host.app`, inside Ratspeak Core's bundle.
#[cfg(target_os = "macos")]
fn helper_app(bundle: &std::path::Path) -> PathBuf {
    bundle.join(format!("Contents/Helpers/{APP_NAME} Host.app"))
}

/// Where Ratspeak Core's bundle is: the override, then LaunchServices' copy.
#[cfg(target_os = "macos")]
fn core_bundle() -> Option<PathBuf> {
    if let Some(bundle) =
        override_path().filter(|path| path.extension().is_some_and(|extension| extension == "app"))
    {
        return Some(bundle);
    }
    // LaunchServices' record, never AppleScript's `path to application`, which
    // launches the app and waits on it.
    ratspeak_shell::core_host::registered_core_app().filter(|path| path.is_dir())
}

/// Whether Core's installed host could serve `data_root` offline now, by its
/// own `--offline --probe`, which writes nothing.
pub(crate) fn offline_possible(data_root: &std::path::Path) -> bool {
    let probe = host_binary().map(|host| {
        let mut command = Command::new(host);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // ratspeakd is a console program; this runs every few seconds.
            command.creation_flags(CREATE_NO_WINDOW);
        }
        command
            .args(offline_args(data_root, true))
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()
            .filter(|output| output.status.success())
            .and_then(|output| serde_json::from_slice::<serde_json::Value>(&output.stdout).ok())
    });
    let reason = match &probe {
        None => "no_host_binary".to_owned(),
        Some(None) => "unanswered".to_owned(),
        Some(Some(probe)) => probe["reason"].as_str().unwrap_or("unreadable").to_owned(),
    };
    let ok = matches!(&probe, Some(Some(probe)) if probe["ok"] == true);
    static SAID: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);
    let mut said = SAID.lock().unwrap_or_else(|error| error.into_inner());
    if said.as_deref() != Some(reason.as_str()) {
        tracing::info!(
            ok,
            reason = reason.as_str(),
            "Ratspeak Core's offline probe"
        );
        *said = Some(reason);
    }
    ok
}

/// Start Core's installed host offline: on macOS its helper through
/// LaunchServices (as Core opens it), elsewhere `ratspeakd` detached.
pub(crate) fn launch_offline(data_root: &std::path::Path) -> Result<(), ShellError> {
    #[cfg(target_os = "macos")]
    {
        let bundle = core_bundle().ok_or_else(not_installed)?;
        let mut args: Vec<OsString> = vec!["-n".into(), "-g".into(), "-j".into(), "-a".into()];
        args.push(helper_app(&bundle).into_os_string());
        args.push("--args".into());
        args.extend(offline_args(data_root, false));
        open(&args)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let host = host_binary().ok_or_else(not_installed)?;
        let mut command = Command::new(host);
        command.args(offline_args(data_root, false));
        spawn_detached(command)
    }
}

fn launch_error(error: std::io::Error) -> ShellError {
    if error.kind() == std::io::ErrorKind::NotFound {
        not_installed()
    } else {
        ShellError::internal(format!("Could not open {APP_NAME}: {error}"))
    }
}

fn not_installed() -> ShellError {
    ShellError::new("not_found", format!("{APP_NAME} is not installed"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_override_executable_reads_as_not_installed() {
        let missing = std::env::temp_dir().join("ratspeak-core-missing-for-test");
        let error = launch(Some(missing.clone()), false).unwrap_err();
        assert_eq!(error.code, "not_found");
        let error = launch(Some(missing), true).unwrap_err();
        assert_eq!(error.code, "not_found");
        assert_eq!(error.message, format!("{APP_NAME} is not installed"));
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn the_network_app_is_looked_for_beside_the_messenger() {
        let folder = Path::new("suite");
        let expected = if cfg!(windows) {
            "ratspeak-core.exe"
        } else {
            "ratspeak-core"
        };
        assert_eq!(installed_beside(folder), folder.join(expected));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_quiet_start_stays_behind_and_asks_for_no_window() {
        let args = open_args(BUNDLE_ID.into(), Some("-b"), true);
        assert_eq!(args, ["-g", "-b", BUNDLE_ID, "--args", "--background"]);
        let args = open_args(BUNDLE_ID.into(), Some("-b"), false);
        assert_eq!(args, ["-b", BUNDLE_ID]);
    }

    /// Where the network app's installers put it and record it.
    #[test]
    fn it_looks_for_the_network_app_where_its_installers_put_it() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../ratspeak-core");
        let network: serde_json::Value =
            serde_json::from_slice(&std::fs::read(root.join("src-tauri/tauri.conf.json")).unwrap())
                .unwrap();
        assert_eq!(network["productName"], APP_NAME);
        assert_eq!(network["bundle"]["publisher"], PUBLISHER);
        let manifest = std::fs::read_to_string(root.join("src-tauri/Cargo.toml")).unwrap();
        assert!(manifest.contains("name = \"ratspeak-core\""));
        #[cfg(not(target_os = "macos"))]
        assert_eq!(BINARY, "ratspeak-core");
        // Linux: Ratspeak's packages recommend Ratspeak Core's and never require it.
        let messenger: serde_json::Value = serde_json::from_slice(
            &std::fs::read(
                std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tauri.conf.json"),
            )
            .unwrap(),
        )
        .unwrap();
        for package in ["deb", "rpm"] {
            let depends = messenger["bundle"]["linux"][package]["depends"]
                .as_array()
                .unwrap();
            assert!(
                !depends.iter().any(|dep| dep == "ratspeak-core"),
                "{package}"
            );
        }
        let linux: serde_json::Value = serde_json::from_slice(
            &std::fs::read(
                std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tauri.linux.conf.json"),
            )
            .unwrap(),
        )
        .unwrap();
        for package in ["deb", "rpm"] {
            let recommends = linux["bundle"]["linux"][package]["recommends"]
                .as_array()
                .unwrap();
            assert!(
                recommends.iter().any(|dep| dep == "ratspeak-core"),
                "{package}"
            );
        }
        let hooks =
            std::fs::read_to_string(root.join("src-tauri/windows/installer-hooks.nsh")).unwrap();
        assert!(hooks.contains(r"App Paths\${MAINBINARYNAME}.exe"));
        assert!(include_str!("network_app.rs").contains(
            ".or_else(|| ratspeak_shell::installed::registered(&executable, PUBLISHER, APP_NAME))"
        ));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn it_opens_the_network_app_by_its_identifier_and_name() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../ratspeak-core/src-tauri/tauri.conf.json");
        let network: serde_json::Value =
            serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        assert_eq!(network["identifier"], BUNDLE_ID);
        assert_eq!(network["productName"], APP_NAME);
    }

    #[test]
    fn the_offline_host_is_asked_for_storage_alone() {
        let root = std::path::Path::new("/tmp/profile");
        let args = offline_args(root, false);
        assert_eq!(args, ["--data-dir", "/tmp/profile", "--offline"]);
        assert_eq!(
            offline_args(root, true),
            ["--data-dir", "/tmp/profile", "--offline", "--probe"]
        );
        for arg in ["--adopt", "--core-agreement", "--supervised"] {
            assert!(!args.iter().any(|given| given == arg), "{arg}");
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_offline_host_is_cores_own_helper() {
        let helper = helper_app(std::path::Path::new("/Applications/Ratspeak Core.app"));
        assert_eq!(
            helper,
            std::path::Path::new(
                "/Applications/Ratspeak Core.app/Contents/Helpers/Ratspeak Core Host.app"
            )
        );
    }

    #[test]
    fn other_launch_failures_keep_their_cause() {
        let error = launch_error(std::io::Error::from(std::io::ErrorKind::PermissionDenied));
        assert_eq!(error.code, "internal_error");
        assert!(error
            .message
            .starts_with(&format!("Could not open {APP_NAME}: ")));
    }
}
