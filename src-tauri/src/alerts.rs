//! Posts Ratspeak's alerts from this window. The rules and texts are
//! the core's (`ratspeak_messenger::alerts`); here they meet the shell's
//! notifier and this window's visibility.

use std::sync::Arc;

use ratspeak_ipc_client::api::attention::Attention;
use ratspeak_ipc_client::api::events;
use ratspeak_ipc_client::api::settings::GetNotificationSettings;
use ratspeak_ipc_client::api::voice::GetCallHistory;
use ratspeak_messenger::alerts::{
    compose_counted, ends_alert_session, hiding_caller, missed_call, missed_in, should_post,
    shown_caller, silenced, Alert, AlertKind, AlertSession, MessageCounts, RingEnded, Ringing,
};
use ratspeak_shell::notifier::{NativeNotification, NativeNotificationKind, TauriNotifier};
use ratspeak_shell::Shell;
#[cfg(not(target_os = "ios"))]
use tauri::Emitter;
use tauri::{AppHandle, Manager};

/// A tapped alert's route, for the page to open (`_routeNotificationTap`).
#[cfg(not(target_os = "ios"))]
pub const ROUTE_EVENT: &str = "notification_route";

/// Messages count until Ratspeak is opened or comes to the front.
struct Counts(Arc<MessageCounts>);

/// The window came to the front.
pub fn focused(app: &AppHandle) {
    if let Some(counts) = app.try_state::<Counts>() {
        counts.0.clear();
    }
    ask_attention(app, None);
}

/// What an alert asks of the desktop while Ratspeak isn't in front: Windows
/// flashes the taskbar button (then keeps it lit until opened), Linux marks
/// the window urgent, macOS bounces the Dock icon. A ringing call keeps asking.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn attention_for(kind: AlertKind) -> tauri::UserAttentionType {
    match kind {
        AlertKind::Call => tauri::UserAttentionType::Critical,
        _ => tauri::UserAttentionType::Informational,
    }
}

/// Ask for, or with `None` withdraw, the user's attention on the window.
fn ask_attention(app: &AppHandle, kind: Option<AlertKind>) {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.request_user_attention(kind.map(attention_for));
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let _ = (app, kind);
}

/// Compose and post this app's alerts from the host's events.
pub fn install(app: &AppHandle) {
    let notifier = Arc::new(TauriNotifier::new(app.clone()));
    let session = Arc::new(AlertSession::default());
    let ringing = Arc::new(Ringing::default());
    let counts = Arc::new(MessageCounts::default());
    app.manage(Counts(Arc::clone(&counts)));
    {
        let counts = Arc::clone(&counts);
        ratspeak_shell::on_visibility(app, move |_, visible| {
            if visible {
                counts.clear();
            }
        });
    }
    // A tap brings the window forward at the alert's conversation, game or
    // room, if this identity session posted it.
    #[cfg(not(target_os = "ios"))]
    {
        let session = Arc::clone(&session);
        let counts = Arc::clone(&counts);
        notifier.on_tap(move |app, route| {
            counts.clear();
            crate::show_main_window(app);
            if session.opens(&route) {
                let _ = app.emit_to("main", ROUTE_EVENT, serde_json::json!({ "route": route }));
            }
        });
    }
    ratspeak_shell::observe(app, move |app, event| {
        if ends_alert_session(&event.name) {
            ringing.forget();
            counts.clear();
            session.end(|| notifier.withdraw_all());
            return;
        }
        if let Some(Ok(update)) =
            ratspeak_ipc_client::event_payload::<events::VoiceCallUpdate>(event)
        {
            if let Some(ended) = ringing.update(&update) {
                ring_ended(app, &notifier, &session, ended);
            }
            return;
        }
        let Some(Ok(attention)) = ratspeak_ipc_client::event_payload::<events::Attention>(event)
        else {
            return;
        };
        if silenced(&attention) {
            return;
        }
        let started = session.current();
        let (app, notifier, session, ringing, counts) = (
            app.clone(),
            Arc::clone(&notifier),
            Arc::clone(&session),
            Arc::clone(&ringing),
            Arc::clone(&counts),
        );
        tauri::async_runtime::spawn(async move {
            let shell = app.state::<Shell>();
            let Ok(settings) = shell.link.invoke(&GetNotificationSettings {}).await else {
                return;
            };
            let hidden = settings.hide_callers;
            let visible = on_screen(&app, &shell);
            if visible {
                // Seen on screen: the page's toast says it, and nothing is counted.
                counts.clear();
                return;
            }
            let alert = hiding_caller(
                compose_counted(&attention, settings.preview, &counts),
                hidden,
            );
            let route = alert.route.clone();
            let id = alert.id;
            let kind = alert.kind;
            session.within(started, &route, |same_session| {
                let post = should_post(settings.enabled, visible, same_session);
                if post {
                    notifier.notify(native(alert));
                    ask_attention(&app, Some(kind));
                    if let Attention::Call { link_id, from, .. } = &attention {
                        ringing.rang(link_id, from, shown_caller(&attention, hidden), id);
                    }
                }
                post
            });
        });
    });
}

/// The call alert goes when ringing ends; one that rang out unanswered
/// becomes a missed call under the caller's name, as on iPhone. A decline leaves none.
fn ring_ended(
    app: &AppHandle,
    notifier: &Arc<TauriNotifier>,
    session: &Arc<AlertSession>,
    ended: RingEnded,
) {
    let RingEnded::Stopped {
        id,
        link_id,
        from,
        caller,
    } = ended
    else {
        if let RingEnded::Answered { id } = ended {
            notifier.withdraw(id);
        }
        ask_attention(app, None);
        return;
    };
    // The ring's own request ends with it; a missed call asks again below.
    ask_attention(app, None);
    let started = session.current();
    let (app, notifier, session) = (app.clone(), Arc::clone(notifier), Arc::clone(session));
    tauri::async_runtime::spawn(async move {
        let shell = app.state::<Shell>();
        let history = shell
            .link
            .invoke(&GetCallHistory {
                limit: Some(1),
                before: None,
            })
            .await;
        if !history.is_ok_and(|history| missed_in(&history, &from)) {
            notifier.withdraw(id);
            return;
        }
        let missed = missed_call(&link_id, &from, &caller);
        let route = missed.route.clone();
        session.within(started, &route, |same_session| {
            notifier.withdraw(id);
            if same_session {
                notifier.notify(native(missed));
                ask_attention(&app, Some(AlertKind::MissedCall));
            }
            same_session
        });
    });
}

/// Shown, not minimized, not hidden with the app (Cmd+H) and focused: only
/// then does the page show its own toast (`RS.isAttentionForeground`).
fn on_screen(app: &AppHandle, shell: &Shell) -> bool {
    shell.link.is_visible()
        && app.get_webview_window("main").is_none_or(|window| {
            window.is_visible().unwrap_or(true)
                && !window.is_minimized().unwrap_or(false)
                && window.is_focused().unwrap_or(false)
        })
}

fn native(alert: Alert) -> NativeNotification {
    let kind = match alert.kind {
        AlertKind::Message => NativeNotificationKind::Message,
        AlertKind::Channel => NativeNotificationKind::Channel,
        AlertKind::Game => NativeNotificationKind::Game,
        AlertKind::Call => NativeNotificationKind::Call,
        AlertKind::MissedCall => NativeNotificationKind::Message,
    };
    NativeNotification::new(kind, alert.title, alert.body, alert.route, alert.id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ratspeak_ipc_client::api::attention::Attention;
    use ratspeak_ipc_client::api::settings::NotificationPreview;
    use ratspeak_messenger::alerts::compose;

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    #[test]
    fn a_ringing_call_keeps_asking_and_every_other_alert_asks_once() {
        assert_eq!(
            attention_for(AlertKind::Call),
            tauri::UserAttentionType::Critical
        );
        for kind in [
            AlertKind::Message,
            AlertKind::Channel,
            AlertKind::Game,
            AlertKind::MissedCall,
        ] {
            assert_eq!(attention_for(kind), tauri::UserAttentionType::Informational);
        }
    }

    #[test]
    fn an_alert_keeps_its_kind_text_route_and_id_on_the_way_to_the_notifier() {
        let alert = compose(
            &Attention::Message {
                source: "ab".repeat(16),
                name: "Alice".into(),
                text: "meet at noon".into(),
                attachment: false,
                renderer: None,
                conversation: None,
                thread: String::new(),
                muted: false,
            },
            NotificationPreview::NameAndMessage,
        );
        let id = alert.id;
        let notification = native(alert);
        assert_eq!(notification.kind, NativeNotificationKind::Message);
        assert_eq!(notification.title, "Message from Alice.");
        assert_eq!(notification.body, "meet at noon");
        assert_eq!(
            notification.thread_id,
            Some(format!("lxmf:{}", "ab".repeat(16)))
        );
        assert_eq!(notification.notification_id, Some(id));
    }
}
