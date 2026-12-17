//! Hide callers (step 6 decision 1, off by default): a call's alert names no
//! one, whoever posts it. The host keeps it beside Previews
//! (`set_hide_callers`), so every app follows it, the terminal Ratspeak
//! included, and Ratspeak Core gets the hidden text in this app's
//! registration on iPhone. Earlier versions kept it in this app's
//! `preferences.json`: the first attach moves that value to the host, once,
//! and Android's `:alerts` honours it until then.

use std::sync::atomic::{AtomicU8, Ordering};

use ratspeak_ipc_client::api::events::NotificationPreviewUpdated;
use ratspeak_ipc_client::api::settings::{GetNotificationSettings, SetHideCallers};
use ratspeak_messenger::alerts::HIDE_CALLERS;
use ratspeak_shell::{preferences, Shell};
use tauri::{AppHandle, Manager};

/// The host's value, for calls that cannot wait for it (CallKit): unknown
/// until the host first answers, which hides, so a cold launch names no one early.
pub(crate) struct HideCallers(AtomicU8);

const UNKNOWN: u8 = 0;
const SHOWN: u8 = 1;
const HIDDEN: u8 = 2;

impl Default for HideCallers {
    fn default() -> Self {
        Self(AtomicU8::new(UNKNOWN))
    }
}

impl HideCallers {
    #[cfg(any(target_os = "ios", test))]
    fn hidden(&self) -> bool {
        self.0.load(Ordering::SeqCst) != SHOWN
    }

    #[cfg(any(target_os = "ios", test))]
    fn known(&self) -> Option<bool> {
        match self.0.load(Ordering::SeqCst) {
            UNKNOWN => None,
            value => Some(value == HIDDEN),
        }
    }

    fn set(&self, hidden: bool) {
        self.0
            .store(if hidden { HIDDEN } else { SHOWN }, Ordering::SeqCst);
    }
}

/// What an earlier version left in `preferences.json`: none once moved.
pub(crate) fn legacy_in(preferences: &serde_json::Value) -> Option<bool> {
    preferences[HIDE_CALLERS].as_bool()
}

/// The host's Hide callers as this window last heard it, for CallKit; hidden until heard.
#[cfg(target_os = "ios")]
pub(crate) fn hidden(app: &AppHandle) -> bool {
    app.try_state::<HideCallers>()
        .is_none_or(|state| state.hidden())
}

/// The host's value if this window has heard it.
#[cfg(target_os = "ios")]
pub(crate) fn known(app: &AppHandle) -> Option<bool> {
    app.try_state::<HideCallers>()
        .and_then(|state| state.known())
}

/// Asks the host now, for a call that must not wait on the attach's own read.
#[cfg(target_os = "ios")]
pub(crate) async fn refresh(app: &AppHandle) -> bool {
    if let Some(shell) = app.try_state::<Shell>() {
        if let Ok(settings) = shell.link.invoke(&GetNotificationSettings {}).await {
            remember(app, settings.hide_callers);
        }
    }
    hidden(app)
}

fn remember(app: &AppHandle, hidden: bool) {
    if let Some(state) = app.try_state::<HideCallers>() {
        state.set(hidden);
    }
}

/// Follows the host's value, and on each attach moves an earlier version's.
pub(crate) fn install(app: &AppHandle) {
    app.manage(HideCallers::default());
    let Some(shell) = app.try_state::<Shell>() else {
        return;
    };
    ratspeak_shell::observe(app, |app, event| {
        if let Some(Ok(settings)) =
            ratspeak_ipc_client::event_payload::<NotificationPreviewUpdated>(event)
        {
            remember(app, settings.hide_callers);
        }
    });
    let mut states = shell.link.subscribe_state();
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut attached = false;
        loop {
            let now = states.borrow_and_update().is_attached();
            if now && !attached {
                attach(&app).await;
            }
            attached = now;
            if states.changed().await.is_err() {
                break;
            }
        }
    });
}

async fn attach(app: &AppHandle) {
    let shell = app.state::<Shell>();
    if let Some(legacy) = legacy_in(&preferences::read(app)) {
        // Only a person's choice to hide moves; off is the host's default too.
        let moved = !legacy
            || shell
                .link
                .invoke(&SetHideCallers { enabled: true })
                .await
                .is_ok();
        if moved && preferences::write(app, HIDE_CALLERS, serde_json::Value::Null).is_ok() {
            tracing::info!(
                reason = "hide_callers_moved",
                "preference moved to the host"
            );
        }
    }
    if let Ok(settings) = shell.link.invoke(&GetNotificationSettings {}).await {
        remember(app, settings.hide_callers);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn callers_stay_hidden_until_the_host_says_otherwise() {
        let state = HideCallers::default();
        assert!(state.hidden(), "unknown hides");
        assert_eq!(state.known(), None);
        state.set(false);
        assert!(!state.hidden());
        assert_eq!(state.known(), Some(false));
        state.set(true);
        assert!(state.hidden());
        assert_eq!(state.known(), Some(true));
    }

    #[test]
    fn only_an_earlier_versions_own_value_is_moved() {
        use serde_json::json;
        assert_eq!(legacy_in(&json!({})), None);
        assert_eq!(legacy_in(&json!({ "hide_callers": null })), None, "moved");
        assert_eq!(legacy_in(&json!({ "hide_callers": "true" })), None);
        assert_eq!(legacy_in(&json!({ "hide_callers": false })), Some(false));
        assert_eq!(
            legacy_in(&json!({ "hide_callers": true, "tray_icon": false })),
            Some(true)
        );
    }
}
