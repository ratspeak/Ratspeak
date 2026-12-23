//! Text, photos, and files shared to Ratspeak from another app: Android's Sharesheet, or the entry in
//! the iPhone's share sheet. They are data, never deep-link commands. Native persistence owns pending
//! items; JavaScript only chooses a recipient and edits an unsent draft. This module has no transport
//! or send capability.

#[cfg(target_os = "android")]
mod android;
#[cfg(any(target_os = "ios", test))]
mod ios;
mod model;
#[cfg(any(target_os = "android", target_os = "ios"))]
mod service;

#[cfg(any(target_os = "android", target_os = "ios"))]
use serde_json::Value;

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
pub(crate) async fn list_text_shares(app: tauri::AppHandle) -> Result<Value, String> {
    service::list(app).await
}

// Only the phones' edit fence reads the generations; unit tests build the rest.
#[cfg_attr(not(any(target_os = "android", target_os = "ios")), allow(dead_code))]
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

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
pub(crate) async fn edit_text_share(
    app: tauri::AppHandle,
    args: TextShareEdit,
) -> Result<Value, String> {
    service::edit(app, args).await
}

/// One part of a shared file, as raw bytes: the iPhone's page prepares it as it does a picked one.
#[cfg(target_os = "ios")]
#[tauri::command]
pub(crate) async fn read_shared_file(
    app: tauri::AppHandle,
    id: String,
    offset: u64,
) -> Result<tauri::ipc::Response, String> {
    service::chunk(app, id, offset)
        .await
        .map(tauri::ipc::Response::new)
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub(crate) fn install(app: &tauri::AppHandle) {
    service::install(app);
}

/// The page looks again for what was shared.
#[cfg(any(target_os = "android", target_os = "ios"))]
pub(crate) fn notify_pending() {
    service::notify();
}
