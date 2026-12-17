//! Text/photos received from Android's Sharesheet are data, never deep-link commands.
//! Native persistence owns pending items; JavaScript only chooses a recipient
//! and edits an unsent draft. This module has no transport/send capability.
//! Android-only: the frontend never offers text sharing elsewhere.

#[cfg(target_os = "android")]
mod android;
mod model;

#[cfg(target_os = "android")]
use serde_json::Value;

#[cfg(target_os = "android")]
#[tauri::command]
pub(crate) async fn list_text_shares(app: tauri::AppHandle) -> Result<Value, String> {
    android::list(app).await
}

// Only Android's edit fence reads the generations; unit tests build the rest.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct TextShareEdit {
    pub id: String,
    pub revision: String,
    pub activity_generation: String,
    pub identity_generation: String,
    pub operation: String,
    pub recipient: Option<String>,
    pub text: Option<String>,
}

#[cfg(target_os = "android")]
#[tauri::command]
pub(crate) async fn edit_text_share(
    app: tauri::AppHandle,
    args: TextShareEdit,
) -> Result<Value, String> {
    android::edit(app, args).await
}

#[cfg(target_os = "android")]
pub(crate) fn install(app: &tauri::AppHandle) {
    android::install(app);
}
#[cfg(target_os = "android")]
pub(crate) fn notify_pending() {
    android::notify();
}
