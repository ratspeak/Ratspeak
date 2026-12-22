//! Android: Ratspeak's own host while Ratspeak Core is not installed, as iOS
//! standalone runs one. It serves the package's data
//! directory, Ratspeak 1.x's own, adopted in place, with the embedded
//! profile: Ratspeak's servers only, no radios, hosting or background. It
//! runs only while Ratspeak is open, reached through a hand-off, never a
//! socket.
//!
//! Never two writers: see `standalone_lock`; this host takes the lock, then
//! looks for Ratspeak Core's claim.
//!
//! With `ios_standalone`, the only files that name `ratspeak_host`.

use std::path::Path;
use std::sync::Mutex;

use ratspeak_host::embedded::{self, EmbeddedHost, Failure, Outcome, Phase};
use ratspeak_host::profile::Profile;
use ratspeak_host::{HostLimits, HostOptions, MemoryPressure};
use ratspeak_ipc_client::api::Secret;
use ratspeak_shell::{recovery, Blocked, ShellError};

use crate::standalone_lock::{admit, Admission, StandaloneLock};

struct Running {
    host: EmbeddedHost,
    /// Serving as the offline host: Ratspeak Core stopped while this profile was still here.
    offline: bool,
    /// Released once the host has ended, so a failed host never reads as busy.
    lock: Option<StandaloneLock>,
}

static HOST: Mutex<Option<Running>> = Mutex::new(None);
/// The lock of a host that did not stop in time: it may still write, so the
/// profile stays this process's until the process ends. POSIX locks go with
/// any descriptor the process closes on the file, so no start takes the lock
/// again meanwhile.
static STUCK: Mutex<Option<StandaloneLock>> = Mutex::new(None);

fn host() -> std::sync::MutexGuard<'static, Option<Running>> {
    HOST.lock().unwrap_or_else(|error| error.into_inner())
}

/// The tunnel's lean sizes, without its transfer cap.
fn limits() -> HostLimits {
    let mut limits = HostLimits::phone_extension();
    limits.transfer_limit_bytes = None;
    limits
}

/// How a start went.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Started {
    Serving,
    /// Ratspeak Core claimed the profile; this host never starts on it again.
    Claimed,
    /// The hand-over service is looking at the lock right now.
    Busy,
    /// The last start failed and nothing asked to try again.
    Failed,
}

/// Serve `root` unless this host already does; returns once it is starting.
/// `offline` serves storage alone, at exactly this build's schema, and never
/// adopts: Continue anyway while Ratspeak Core is stopped before its move.
pub(crate) fn start(
    root: &Path,
    no_backup: &Path,
    version: &str,
    retry: bool,
    offline: bool,
) -> Started {
    if host()
        .as_ref()
        .is_some_and(|current| current.offline != offline)
    {
        stop();
    }
    let mut running = host();
    if let Some(current) = running.as_mut() {
        match current.host.phase() {
            // A failed start stays failed until a retry.
            Phase::Ended(Outcome::Failed(_)) if !retry => {
                current.lock = None;
                return Started::Failed;
            }
            Phase::Ended(_) => {}
            _ => return Started::Serving,
        }
    }
    if STUCK
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .is_some()
    {
        return Started::Busy;
    }
    let lock = match admit(no_backup) {
        Admission::Granted(lock) => lock,
        Admission::Busy => return Started::Busy,
        Admission::Claimed => return Started::Claimed,
    };
    let options = if offline {
        HostOptions {
            endpoint: None,
            profile: Profile::Offline,
            exact_schema: true,
            ..HostOptions::default()
        }
    } else {
        HostOptions {
            endpoint: None,
            profile: Profile::Embedded,
            // The store update replaced Ratspeak 1.x in place; its data is this app's to adopt.
            adopt_legacy: true,
            keystore: ratspeak_host::KeystoreChoice::for_apps(),
            ..HostOptions::default()
        }
    };
    let limits = if offline {
        HostLimits::offline()
    } else {
        limits()
    };
    match EmbeddedHost::start(root.to_path_buf(), version, limits, options) {
        Ok(started) => {
            *running = Some(Running {
                host: started,
                offline,
                lock: Some(lock),
            });
            Started::Serving
        }
        Err(error) => {
            tracing::error!(
                reason = "standalone_start_failed",
                kind = ?error.kind(),
                "Ratspeak's own host did not start"
            );
            Started::Failed
        }
    }
}

/// Stop the host, wait for it to give the profile back, then the lock; a host
/// that does not stop in time keeps it (`STUCK`).
pub(crate) fn stop() {
    let Some(running) = host().take() else {
        return;
    };
    if running.host.stop().is_none() {
        tracing::warn!(
            reason = "standalone_stop_timeout",
            "Ratspeak's own host did not stop in time; its lock stays until Ratspeak ends"
        );
        if let Some(lock) = running.lock {
            *STUCK.lock().unwrap_or_else(|error| error.into_inner()) = Some(lock);
        }
        return;
    }
    drop(running.lock);
}

/// Open the encrypted profile this phone lost the key for with a recovery
/// phrase or an exported identity.
pub(crate) fn recover(
    root: &Path,
    no_backup: &Path,
    secret: &Secret,
    pin: Option<&Secret>,
) -> Result<(), ShellError> {
    unserved(no_backup, || recovery::recover_here(root, secret, pin))
}

/// Open the profile with its passcode, the first time since the phone started.
pub(crate) fn unlock(root: &Path, no_backup: &Path, passcode: &Secret) -> Result<(), ShellError> {
    unserved(no_backup, || recovery::unlock_here(root, passcode))
}

/// Delete the encrypted profile nothing here opens.
pub(crate) fn start_over(root: &Path, no_backup: &Path) -> Result<(), ShellError> {
    unserved(no_backup, || recovery::start_over_here(root))
}

/// Run `work` while no host of this process starts and Ratspeak Core does not
/// take the profile.
fn unserved(
    no_backup: &Path,
    work: impl FnOnce() -> Result<(), ShellError>,
) -> Result<(), ShellError> {
    let busy = || recovery::refused("busy");
    let mut running = host();
    if let Some(current) = running.as_mut() {
        if !matches!(current.host.phase(), Phase::Ended(_)) {
            return Err(busy());
        }
        current.lock = None;
    }
    if STUCK
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .is_some()
    {
        return Err(busy());
    }
    let Admission::Granted(_lock) = admit(no_backup) else {
        return Err(busy());
    };
    work()
}

fn phase() -> Option<Phase> {
    let mut running = host();
    let current = running.as_mut()?;
    let phase = current.host.phase();
    if matches!(phase, Phase::Ended(_)) {
        current.lock = None;
    }
    Some(phase)
}

/// What the gate says while this host does not serve.
pub(crate) fn blocked() -> Option<Blocked> {
    match phase()? {
        Phase::Starting => Some(Blocked::Starting),
        Phase::Serving | Phase::Ended(Outcome::Stopped | Outcome::ClientStop) => None,
        Phase::Ended(Outcome::Failed(failure)) => Some(match failure {
            Failure::Storage => Blocked::Storage,
            Failure::NewerSchema => Blocked::NewerDatabase,
            Failure::KeyLost => Blocked::KeyLost,
            Failure::PasscodeNeeded => Blocked::PasscodeNeeded,
            Failure::KeystoreUnavailable => Blocked::KeystoreUnavailable,
            Failure::NoSpace { .. } | Failure::AdoptionFailed => Blocked::AdoptFailed,
            Failure::ProfileBusy
            | Failure::SocketPath
            | Failure::LegacyProfile
            | Failure::SchemaMismatch => Blocked::Failed,
        }),
    }
}

/// The one-time update of Ratspeak 1.x's data that did not finish, for its screen.
pub(crate) fn failure() -> Option<(&'static str, Option<u64>)> {
    match phase()? {
        Phase::Ended(Outcome::Failed(Failure::NoSpace { short_by })) => {
            Some(("no_space", short_by))
        }
        Phase::Ended(Outcome::Failed(Failure::AdoptionFailed)) => Some(("adoption_failed", None)),
        _ => None,
    }
}

pub(crate) fn memory_pressure() {
    if let Some(running) = host().as_ref() {
        running.host.memory_pressure(MemoryPressure::Warning);
    }
}

/// What Ratspeak Core's move copies: every regular file of the profile's entries.
pub(crate) fn profile_bytes(root: &Path) -> u64 {
    fn walk(path: &Path) -> u64 {
        match std::fs::symlink_metadata(path) {
            Ok(meta) if meta.is_dir() => std::fs::read_dir(path)
                .map(|entries| entries.flatten().map(|entry| walk(&entry.path())).sum())
                .unwrap_or(0),
            Ok(meta) if meta.is_file() => meta.len(),
            _ => 0,
        }
    }
    ratspeak_host::host::PROFILE_ENTRIES
        .iter()
        .map(|entry| walk(&root.join(entry)))
        .sum()
}

/// The handoff connector's standalone half: a fresh pair to this host.
/// Whether the offline host could serve Ratspeak's own folder: an identity
/// with no PIN or key, at exactly this build's schema. Reads without writing.
pub(crate) fn offline_possible(root: &Path) -> bool {
    ratspeak_host::offline::schema_matches(root)
        && ratspeak_host::offline::active_protected(root) == Some(false)
}

pub(crate) fn connector() -> ratspeak_ipc_client::HandoffConnector {
    embedded::connector()
}
