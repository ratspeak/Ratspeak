//! Ratspeak Core's Diagnostic log switch reaches this window's own log too
//! (`logs/messenger`): it follows the host's setting when it attaches and
//! whenever the switch moves. Phones keep no file log.

use ratspeak_ipc_client::api::events::DiagnosticLogUpdated;
use ratspeak_ipc_client::api::system::GetDiagnosticLog;
use ratspeak_shell::Shell;
use tauri::{AppHandle, Manager};

/// After `init_tracing`, which names this process's log folder.
pub(crate) fn follow(app: &AppHandle) {
    let Some(shell) = app.try_state::<Shell>() else {
        return;
    };
    ratspeak_shell::observe(app, |_, event| {
        if let Some(Ok(log)) = ratspeak_ipc_client::event_payload::<DiagnosticLogUpdated>(event) {
            apply(log.enabled);
        }
    });
    let mut states = shell.link.subscribe_state();
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut attached = false;
        loop {
            let now = states.borrow_and_update().is_attached();
            if now && !attached {
                let shell = app.state::<Shell>();
                if let Ok(log) = shell.link.invoke(&GetDiagnosticLog {}).await {
                    apply(log.enabled);
                }
            }
            attached = now;
            if states.changed().await.is_err() {
                break;
            }
        }
    });
}

fn apply(enabled: bool) {
    if ratspeak_diagnostics::file_log_enabled() != enabled
        && ratspeak_diagnostics::set_file_log(enabled).is_err()
    {
        tracing::warn!(
            reason = "file_writer_unavailable",
            "diagnostic log not switched"
        );
    }
}
