//! Android: this window's own visibility. The network runs in `:network`, so
//! a resumed window names the presentation a shared draft's edit must still
//! belong to; whether it is seen the activity reports itself.

use std::sync::Mutex;

#[derive(Default)]
struct Presentation {
    generation: u64,
    resumed: bool,
}

static PRESENTATION: Mutex<Presentation> = Mutex::new(Presentation {
    generation: 0,
    resumed: false,
});

fn presentation() -> std::sync::MutexGuard<'static, Presentation> {
    PRESENTATION
        .lock()
        .unwrap_or_else(|error| error.into_inner())
}

/// Each resume is a new presentation; a paused window owns none.
fn set_resumed(resumed: bool) {
    let mut current = presentation();
    if resumed && !current.resumed {
        current.generation += 1;
    }
    current.resumed = resumed;
}

/// The current presentation's generation, if the window is resumed and (when
/// given) it is still `expected`.
pub(crate) fn with_presentation_owner(expected: Option<&str>) -> Option<String> {
    let current = presentation();
    let generation = current.generation.to_string();
    (current.resumed && expected.is_none_or(|expected| expected == generation))
        .then_some(generation)
}

/// The activity is being shown as its window is made. Its first resume came
/// before that window existed, so Tauri reported it to none. Whether it is
/// seen comes from the activity itself (`RatspeakUiBridge`).
#[cfg(target_os = "android")]
pub(crate) fn window_created() {
    set_resumed(true);
}

#[cfg(target_os = "android")]
pub(crate) fn on_run_event(app: &tauri::AppHandle, event: &tauri::RunEvent) {
    // The activity ends this process (`RatspeakUiBridge.windowDestroyed`); an
    // exit from this thread would run the exit handlers under ART and abort.
    if let tauri::RunEvent::ExitRequested {
        code: None, api, ..
    } = event
    {
        api.prevent_exit();
        return;
    }
    let visible = match event {
        tauri::RunEvent::WindowEvent {
            event: tauri::WindowEvent::Resumed,
            ..
        } => true,
        tauri::RunEvent::WindowEvent {
            event: tauri::WindowEvent::Suspended,
            ..
        } => false,
        _ => return,
    };
    set_resumed(visible);
    if visible {
        // A share that arrived while the page was away is offered again.
        crate::channel_deep_link::notify_pending(app);
        crate::paper_deep_link::notify_pending(app);
        crate::text_share::notify_pending();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_draft_belongs_to_one_resumed_presentation() {
        set_resumed(false);
        assert!(with_presentation_owner(None).is_none());
        set_resumed(true);
        let first = with_presentation_owner(None).expect("resumed");
        assert_eq!(with_presentation_owner(Some(&first)), Some(first.clone()));
        set_resumed(false);
        set_resumed(true);
        assert!(with_presentation_owner(Some(&first)).is_none());
    }
}
