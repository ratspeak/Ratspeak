//! Saves a received attachment where the user chooses. The messenger core
//! streams it from the host in bounded chunks; this process never reads host
//! storage.

use std::path::PathBuf;
use std::time::Duration;

use ratspeak_messenger::files;
use ratspeak_shell::{Shell, ShellError};
use tauri::{AppHandle, State};

const SAVE_DIALOG_TIMEOUT: Duration = Duration::from_secs(600);

#[tauri::command]
pub(crate) async fn save_stored_attachment_native(
    app: AppHandle,
    shell: State<'_, Shell>,
    stored_name: String,
) -> Result<String, ShellError> {
    let metadata = files::metadata(&shell.link, &stored_name).await?;
    let filename = files::suggested_name(&metadata).to_owned();
    let Some(destination) = choose_destination(&app, filename).await? else {
        return Ok("cancelled".into());
    };
    files::save(&shell.link, &stored_name, &metadata, &destination).await?;
    Ok("complete".into())
}

/// The portal's dialog is another process: waiting on it here keeps GTK's main loop running.
#[cfg(target_os = "linux")]
async fn choose_destination(
    _app: &AppHandle,
    filename: String,
) -> Result<Option<PathBuf>, ShellError> {
    let dialog = rfd::AsyncFileDialog::new()
        .set_file_name(filename)
        .save_file();
    match tokio::time::timeout(SAVE_DIALOG_TIMEOUT, dialog).await {
        Ok(destination) => Ok(destination.map(|file| file.path().to_path_buf())),
        Err(_) => Err(ShellError::internal("Save dialog did not respond")),
    }
}

#[cfg(not(target_os = "linux"))]
async fn choose_destination(
    app: &AppHandle,
    filename: String,
) -> Result<Option<PathBuf>, ShellError> {
    let (selected, selection) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = selected.send(rfd::FileDialog::new().set_file_name(filename).save_file());
    })
    .map_err(|error| ShellError::internal(format!("Could not open the save dialog: {error}")))?;
    match tokio::time::timeout(SAVE_DIALOG_TIMEOUT, selection).await {
        Ok(Ok(destination)) => Ok(destination),
        Ok(Err(_)) => Err(ShellError::internal("Save dialog task failed")),
        Err(_) => Err(ShellError::internal("Save dialog did not respond")),
    }
}
