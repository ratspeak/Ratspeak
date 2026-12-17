//! The page keeps Ratspeak's link to Ratspeak Core while it stages an
//! attachment, so a phone's paused window does not drop a staging the host
//! holds only in memory. Each hold ends when the page releases it.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use ratspeak_ipc_client::LinkHold;
use ratspeak_shell::Shell;
use tauri::State;

#[derive(Default)]
pub(crate) struct LinkHolds {
    next: AtomicU64,
    held: Mutex<HashMap<u64, LinkHold>>,
}

/// At most this many at once; a page that never released one cannot hold the link for ever.
const MAX_HOLDS: usize = 8;

#[tauri::command]
pub(crate) fn hold_host_link(shell: State<'_, Shell>, holds: State<'_, LinkHolds>) -> u64 {
    let id = holds.next.fetch_add(1, Ordering::Relaxed) + 1;
    let mut held = holds
        .held
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if held.len() >= MAX_HOLDS {
        if let Some(oldest) = held.keys().min().copied() {
            held.remove(&oldest);
        }
    }
    held.insert(id, shell.link.hold());
    id
}

#[tauri::command]
pub(crate) fn release_host_link(holds: State<'_, LinkHolds>, hold: u64) -> bool {
    holds
        .held
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .remove(&hold)
        .is_some()
}
