//! iOS: Ratspeak's own host while Ratspeak Core is not installed. It serves the app's private folder, Ratspeak
//! 1.x's own, adopted in place, with the embedded profile: Ratspeak's
//! servers only, no radios, hosting or background. Once Ratspeak Core was
//! deleted it may serve the profile Ratspeak Core left in the group instead,
//! under that profile's owner lock. It runs only while
//! Ratspeak is open and is reached through a hand-off, never a socket. The
//! move to Ratspeak Core stages the private profile there with renames while
//! the host is stopped.
//!
//! While Ratspeak Core is off and Continue anyway was chosen, the same host
//! runs as the offline host on Ratspeak Core's group profile: storage alone,
//! exactly this build's schema, and stopped before Ratspeak is suspended.
//!
//! The only file that names `ratspeak_host` (a source contract holds it).

use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use ratspeak_host::embedded::{self, EmbeddedHost, Failure, Outcome, Phase};
use ratspeak_host::profile::Profile;
use ratspeak_host::{profile_move, HostLimits, HostOptions, MemoryPressure};
use ratspeak_shell::Blocked;

use crate::ios_client::Staging;

/// The running host and the root it serves.
static HOST: Mutex<Option<(PathBuf, EmbeddedHost)>> = Mutex::new(None);

fn host() -> std::sync::MutexGuard<'static, Option<(PathBuf, EmbeddedHost)>> {
    HOST.lock().unwrap_or_else(|error| error.into_inner())
}

/// The tunnel's lean sizes, without its 1 MB transfer cap: the app's own
/// process has no 50 MiB limit.
fn limits() -> HostLimits {
    let mut limits = HostLimits::phone_extension();
    limits.transfer_limit_bytes = None;
    limits
}

/// Serve `root` unless a host already does; returns once it is starting. A
/// host serving another root stops first, so one root has one host.
pub(crate) fn start(root: &Path, version: &str, adopt_legacy: bool) {
    let mut running = host();
    let live = running
        .as_ref()
        .filter(|(_, current)| !matches!(current.phase(), Phase::Ended(_)))
        .map(|(served, _)| served == root);
    match live {
        Some(true) => return,
        Some(false) => {
            let stopped = running.take().and_then(|(_, other)| other.stop());
            if stopped.is_none() {
                tracing::warn!(
                    reason = "standalone_stop_timeout",
                    "Ratspeak's own host did not stop in time"
                );
                return;
            }
        }
        None => {}
    }
    let options = HostOptions {
        endpoint: None,
        profile: Profile::Embedded,
        // The App Store update replaced Ratspeak 1.x in place: its data is this app's to adopt.
        adopt_legacy,
        keystore: ratspeak_host::KeystoreChoice::for_apps(),
        ..HostOptions::default()
    };
    match EmbeddedHost::start(root.to_path_buf(), version, limits(), options) {
        Ok(started) => *running = Some((root.to_path_buf(), started)),
        Err(error) => tracing::error!(
            reason = "standalone_start_failed",
            kind = ?error.kind(),
            "Ratspeak's own host did not start"
        ),
    }
}

/// The offline host's stop, before a suspension: 250 ms is the aim.
const OFFLINE_STOP_BUDGET: Duration = Duration::from_secs(2);

/// Serve Ratspeak Core's group profile offline: no runtime, no migration,
/// and nothing if its schema is not exactly this build's.
pub(crate) fn start_offline(root: &Path, version: &str) {
    let mut running = host();
    if running.as_ref().is_some_and(|(served, current)| {
        served == root && !matches!(current.phase(), Phase::Ended(_))
    }) {
        return;
    }
    if let Some((_, other)) = running.take() {
        if other.stop().is_none() {
            return;
        }
    }
    let options = HostOptions {
        endpoint: None,
        profile: Profile::Offline,
        exact_schema: true,
        ..HostOptions::default()
    };
    match EmbeddedHost::start(root.to_path_buf(), version, HostLimits::offline(), options) {
        Ok(started) => *running = Some((root.to_path_buf(), started)),
        Err(error) => tracing::error!(
            reason = "offline_start_failed",
            kind = ?error.kind(),
            "the offline host did not start"
        ),
    }
}

/// Stop at once and give the profile back within the budget; past it the
/// lock goes anyway, since a suspended app must hold none in the group.
pub(crate) fn stop_offline() {
    let Some((root, running)) = host().take() else {
        return;
    };
    let started = Instant::now();
    if running.stop_within(OFFLINE_STOP_BUDGET).is_none() {
        embedded::abandon_profile(&root);
    }
    tracing::info!(
        ms = started.elapsed().as_millis() as u64,
        "the offline host stopped"
    );
}

/// Whether the offline host could serve `root`: an identity with no PIN or
/// key, at exactly this build's schema. Reads without writing.
pub(crate) fn offline_possible(root: &Path) -> bool {
    ratspeak_host::offline::schema_matches(root)
        && ratspeak_host::offline::active_protected(root) == Some(false)
}

/// What the gate says while the offline host does not serve: a profile
/// another host holds means Ratspeak Core is coming.
pub(crate) fn offline_blocked() -> Option<Blocked> {
    // The phase is read and the lock let go before `blocked`, which takes it again.
    match phase()? {
        Phase::Ended(Outcome::Failed(Failure::ProfileBusy)) => None,
        _ => blocked(),
    }
}

/// The running host's phase; the lock is held only while it is read.
fn phase() -> Option<Phase> {
    host().as_ref().map(|(_, running)| running.phase())
}

/// Stop the host and wait for it to give the profile back.
pub(crate) fn stop() {
    let Some((_, running)) = host().take() else {
        return;
    };
    if running.stop().is_none() {
        tracing::warn!(
            reason = "standalone_stop_timeout",
            "Ratspeak's own host did not stop in time"
        );
    }
}

/// What the gate says while this host does not serve.
pub(crate) fn blocked() -> Option<Blocked> {
    match phase()? {
        Phase::Starting => Some(Blocked::Starting),
        Phase::Serving | Phase::Ended(Outcome::Stopped | Outcome::ClientStop) => None,
        Phase::Ended(Outcome::Failed(failure)) => Some(failed(failure)),
    }
}

/// The gate's reason for a host that did not start: the one-time update's own.
fn failed(failure: Failure) -> Blocked {
    match failure {
        Failure::Storage => Blocked::Storage,
        Failure::NewerSchema => Blocked::NewerDatabase,
        Failure::KeyLost => Blocked::KeyLost,
        Failure::PasscodeNeeded => Blocked::PasscodeNeeded,
        Failure::KeystoreUnavailable => Blocked::KeystoreUnavailable,
        Failure::NoSpace { .. } | Failure::AdoptionFailed => Blocked::AdoptFailed,
        Failure::LegacyProfile => Blocked::LegacyProfile,
        Failure::ProfileBusy | Failure::SocketPath | Failure::SchemaMismatch => Blocked::Failed,
    }
}

/// iOS's memory warning: the host gives back what it can.
pub(crate) fn memory_pressure() {
    if let Some((_, running)) = host().as_ref() {
        running.memory_pressure(MemoryPressure::Warning);
    }
}

/// The handoff connector's standalone half: a fresh pair to this host.
pub(crate) fn connector() -> ratspeak_ipc_client::HandoffConnector {
    embedded::connector()
}

/// What the profile's move has staged in the network's data root.
pub(crate) fn staging(network_root: &Path) -> io::Result<Staging> {
    if profile_move::staged_root(network_root)?.is_some() {
        return Ok(Staging::Complete);
    }
    match std::fs::symlink_metadata(network_root.join(profile_move::INCOMING)) {
        Ok(_) => Ok(Staging::Partial),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Staging::None),
        Err(error) => Err(error),
    }
}

/// Ratspeak Core left what Ratspeak staged: it is too old for it.
pub(crate) fn refused(network_root: &Path) -> bool {
    profile_move::refusal(network_root).is_some()
}

/// The schema of the profile under `root`, read without writing.
pub(crate) fn schema(root: &Path) -> Option<i64> {
    ratspeak_host::db::adoption::stored_schema(root)
        .ok()
        .flatten()
}

pub(crate) fn encrypted(root: &Path) -> bool {
    matches!(
        ratspeak_host::db::cipher::profile_encrypted(root),
        Ok(Some(true))
    )
}

/// What Ratspeak tells Ratspeak Core of its profile, read without a host.
pub(crate) fn summary(root: &Path) -> io::Result<profile_move::Summary> {
    profile_move::summary(root)
}

/// Ratspeak Core has taken what Ratspeak staged.
pub(crate) fn received(network_root: &Path) -> bool {
    matches!(profile_move::receipt(network_root), Ok(Some(_)))
}

/// Stage the private profile in the network's data root; the host must be
/// stopped. False when there was nothing to move.
pub(crate) fn move_into(private: &Path, network_root: &Path) -> io::Result<bool> {
    stop();
    profile_move::move_into(private, network_root)
}

/// Ratspeak Core confirmed: delete what is left of Ratspeak's copy, then
/// the receipt that said so.
pub(crate) fn release(private: &Path, network_root: &Path) -> io::Result<()> {
    stop();
    profile_move::release_private(private, network_root)?;
    profile_move::clear_receipt(network_root)
}
