//! Never two writers on Android: Ratspeak Core takes Ratspeak's profile
//! through `RatspeakProfileHandoverService` in another process, which writes its
//! claim (`profile-claimed`) and then checks the own host's lock
//! (`standalone.lock`, a POSIX record lock that Kotlin's `FileChannel.tryLock`
//! sees). The own host takes the lock and then checks the claim, so one of the
//! two always sees the other. Free of the host's crates, so it is tested on every
//! system.

use std::fs::{File, OpenOptions};
use std::io;
use std::os::fd::AsRawFd;
use std::path::Path;

/// Written by the hand-over service before it looks at the lock.
pub(crate) const CLAIM: &str = "profile-claimed";
/// Held for as long as the own host may write the profile.
pub(crate) const LOCK: &str = "standalone.lock";

pub(crate) fn claimed(no_backup: &Path) -> bool {
    no_backup.join(CLAIM).exists()
}

/// Ratspeak Core is not installed, so nothing is pulling: its claim is void.
pub(crate) fn clear_claim(no_backup: &Path) {
    match std::fs::remove_file(no_backup.join(CLAIM)) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => {
            tracing::warn!(reason = "claim_not_cleared", kind = ?error.kind(), "a stale claim stays");
        }
        _ => {}
    }
}

/// Whether the own host may start on the profile now.
// Only Android's own host holds the lock it grants; elsewhere the tests do.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub(crate) enum Admission {
    /// Start, holding this for as long as the host may write.
    Granted(StandaloneLock),
    /// The hand-over service is reading the lock right now.
    Busy,
    /// Ratspeak Core claimed the profile: never again.
    Claimed,
}

/// The lock first, then the claim: the order the protocol needs.
pub(crate) fn admit(no_backup: &Path) -> Admission {
    let Some(lock) = StandaloneLock::take(&no_backup.join(LOCK)) else {
        return Admission::Busy;
    };
    if claimed(no_backup) {
        return Admission::Claimed;
    }
    Admission::Granted(lock)
}

/// An exclusive POSIX record lock on the whole file, the kind Kotlin's
/// `FileChannel.tryLock` takes, so the hand-over service in another process
/// sees it. Released when the file closes.
pub(crate) struct StandaloneLock(#[allow(dead_code)] File);

impl StandaloneLock {
    /// `None` while another process holds it.
    pub(crate) fn take(path: &Path) -> Option<Self> {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(path)
            .ok()?;
        // SAFETY: a zeroed `flock` is a valid value; every field is set below.
        let mut lock: libc::flock = unsafe { std::mem::zeroed() };
        lock.l_type = libc::F_WRLCK as _;
        lock.l_whence = libc::SEEK_SET as _;
        lock.l_start = 0;
        lock.l_len = 0;
        // SAFETY: a valid descriptor and a fully initialized `flock`.
        let taken = unsafe { libc::fcntl(file.as_raw_fd(), libc::F_SETLK, &lock) } == 0;
        taken.then_some(Self(file))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};

    /// Another process's POSIX lock on `path` (Python's `fcntl.lockf`, as
    /// Kotlin's `FileChannel.tryLock` takes it): `true` when it got the lock.
    fn other_process_locks(path: &Path, hold: bool) -> std::process::Child {
        let script = format!(
            "import fcntl,sys,time\nf=open({:?},'a+')\ntry:\n fcntl.lockf(f,fcntl.LOCK_EX|fcntl.LOCK_NB)\nexcept OSError:\n print('busy',flush=True);sys.exit(0)\nprint('locked',flush=True)\n{}",
            path.to_str().unwrap(),
            if hold { "time.sleep(30)" } else { "" }
        );
        Command::new("python3")
            .args(["-I", "-c", &script])
            .stdout(Stdio::piped())
            .spawn()
            .unwrap()
    }

    fn first_line(child: &mut std::process::Child) -> String {
        use std::io::BufRead;
        let mut line = String::new();
        std::io::BufReader::new(child.stdout.as_mut().unwrap())
            .read_line(&mut line)
            .unwrap();
        line.trim().to_owned()
    }

    #[test]
    fn the_own_hosts_lock_and_the_hand_over_services_exclude_each_other() {
        let dir =
            std::env::temp_dir().join(format!("ratspeak-standalone-lock-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join(LOCK);

        let held = StandaloneLock::take(&path).expect("free");
        let mut probe = other_process_locks(&path, false);
        assert_eq!(
            first_line(&mut probe),
            "busy",
            "the service sees the own host"
        );
        probe.wait().unwrap();
        drop(held);
        let mut probe = other_process_locks(&path, false);
        assert_eq!(first_line(&mut probe), "locked", "released once dropped");
        probe.wait().unwrap();

        let mut service = other_process_locks(&path, true);
        assert_eq!(first_line(&mut service), "locked");
        assert!(
            StandaloneLock::take(&path).is_none(),
            "the own host waits for the service"
        );
        service.kill().unwrap();
        service.wait().unwrap();
        assert!(StandaloneLock::take(&path).is_some());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_own_host_never_starts_on_a_claimed_profile_or_beside_the_service() {
        let dir =
            std::env::temp_dir().join(format!("ratspeak-standalone-admit-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert!(matches!(admit(&dir), Admission::Granted(_)));
        // The service holds the lock while it looks.
        let mut service = other_process_locks(&dir.join(LOCK), true);
        assert_eq!(first_line(&mut service), "locked");
        assert!(matches!(admit(&dir), Admission::Busy));
        service.kill().unwrap();
        service.wait().unwrap();
        // Claimed while the lock is free: never again, and the lock is not kept.
        std::fs::write(dir.join(CLAIM), b"").unwrap();
        assert!(matches!(admit(&dir), Admission::Claimed));
        let mut probe = other_process_locks(&dir.join(LOCK), false);
        assert_eq!(
            first_line(&mut probe),
            "locked",
            "a refused start keeps no lock"
        );
        probe.wait().unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_claim_is_seen_and_cleared_only_by_name() {
        let dir =
            std::env::temp_dir().join(format!("ratspeak-standalone-claim-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!claimed(&dir));
        std::fs::write(dir.join(CLAIM), b"").unwrap();
        assert!(claimed(&dir));
        clear_claim(&dir);
        assert!(!claimed(&dir));
        clear_claim(&dir);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
