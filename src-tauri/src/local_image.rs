//! iPhone and iPad as Ratspeak Core's client: the tunnel resizes no photo
//! (`prepares_images` false), so this window prepares it in its own process
//! with the host's own code, resized and its metadata gone, and stages the
//! result `prepared`; the host checks it at send. The
//! picked bytes and their resized copy stay in this app's tmp until staged.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use base64::Engine as _;
use ratspeak_host::image_attachment::{
    inspect_image_attachment, prepare_image_attachment, ImageAttachmentError, ProfileLimits as _,
};
use ratspeak_ipc_client::api::messaging::{
    AppendAttachmentStage, AppendAttachmentStageArgs, BeginAttachmentStage,
    BeginAttachmentStageArgs, CancelAttachmentStage, ImageAttachmentInspection, ImageSizeProfile,
    PreparedImage,
};
use ratspeak_shell::{Shell, ShellError};
use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State};

/// The photos picked and not yet staged, by token.
#[derive(Default)]
pub(crate) struct LocalImages {
    next: AtomicU64,
    picked: Mutex<HashMap<String, PathBuf>>,
}

impl LocalImages {
    fn take(&self, token: &str) -> Option<PathBuf> {
        self.picked
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .remove(token)
    }
}

#[derive(Serialize)]
pub(crate) struct LocalInspection {
    token: String,
    inspection: ImageAttachmentInspection,
}

#[derive(Deserialize)]
pub(crate) struct LocalPrepareArgs {
    token: String,
    profile: ImageSizeProfile,
    #[serde(default)]
    automatic: bool,
    file_name: String,
    #[serde(default)]
    dest_hash: Option<String>,
    /// The host's `max_attachment_bytes`: the resized photo must fit it.
    limit: usize,
}

fn folder(app: &AppHandle) -> Result<PathBuf, ShellError> {
    let dir = app
        .path()
        .temp_dir()
        .map_err(|_| ShellError::internal("No folder for photos"))?
        .join("local-images");
    std::fs::create_dir_all(&dir)
        .map_err(|_| ShellError::internal("Could not prepare the photo"))?;
    Ok(dir)
}

/// The picked photo's bytes, as the request's raw body.
#[tauri::command]
pub(crate) async fn inspect_image_locally(
    app: AppHandle,
    images: State<'_, LocalImages>,
    request: Request<'_>,
) -> Result<LocalInspection, ShellError> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(ShellError::bad_request("The photo's bytes are missing"));
    };
    let token = format!("{:016x}", images.next.fetch_add(1, Ordering::Relaxed));
    let path = folder(&app)?.join(format!("{token}.picked"));
    std::fs::write(&path, bytes).map_err(|_| ShellError::internal("Could not read the photo"))?;
    let inspected = path.clone();
    let inspection =
        tauri::async_runtime::spawn_blocking(move || inspect_image_attachment(&inspected))
            .await
            .map_err(|_| ShellError::internal("Photo inspection stopped"))?;
    let inspection = match inspection {
        Ok(inspection) => inspection,
        Err(error) => {
            let _ = std::fs::remove_file(&path);
            return Err(refusal(error));
        }
    };
    images
        .picked
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .insert(token.clone(), path);
    Ok(LocalInspection { token, inspection })
}

/// Resizes the picked photo, then stages it with the host as prepared.
#[tauri::command]
pub(crate) async fn prepare_image_locally(
    app: AppHandle,
    shell: State<'_, Shell>,
    images: State<'_, LocalImages>,
    args: LocalPrepareArgs,
) -> Result<PreparedImage, ShellError> {
    let source = images
        .take(&args.token)
        .ok_or_else(|| ShellError::new("not_found", "The photo is gone; pick it again"))?;
    let output = folder(&app)?.join(format!("{}.prepared", args.token));
    let (from, to, name, profile, automatic, limit) = (
        source.clone(),
        output.clone(),
        args.file_name.clone(),
        args.profile,
        args.automatic,
        args.limit,
    );
    let prepared = tauri::async_runtime::spawn_blocking(move || {
        // As the host does: an automatic choice fits a Medium photo; the cap is checked once resized.
        let limit = if automatic {
            ImageSizeProfile::Medium
                .byte_ceiling()
                .map_or(limit, |ceiling| ceiling.min(limit))
        } else {
            limit
        };
        match prepare_image_attachment(&from, &to, &name, profile, limit) {
            Err(ImageAttachmentError::OutputTooLarge) if automatic => {
                prepare_image_attachment(&from, &to, &name, ImageSizeProfile::Medium, limit)
            }
            result => result,
        }
    })
    .await
    .map_err(|_| ShellError::internal("Photo preparation stopped"));
    let _ = std::fs::remove_file(&source);
    let prepared = match prepared {
        Ok(Ok(prepared)) => prepared,
        Ok(Err(error)) => {
            let _ = std::fs::remove_file(&output);
            return Err(refusal(error));
        }
        Err(error) => {
            let _ = std::fs::remove_file(&output);
            return Err(error);
        }
    };
    let staged = stage(
        &shell,
        &prepared.path,
        &prepared.file_name,
        prepared.mime,
        prepared.size,
        args.dest_hash,
    )
    .await;
    let _ = std::fs::remove_file(&prepared.path);
    Ok(PreparedImage {
        token: staged?,
        file_name: prepared.file_name,
        mime: prepared.mime.to_owned(),
        size: prepared.size,
        width: prepared.width,
        height: prepared.height,
        profile: prepared.profile,
        preview_mime: prepared.preview_mime.to_owned(),
        preview_base64: base64::engine::general_purpose::STANDARD.encode(prepared.preview_bytes),
    })
}

/// A picked photo the person sends as a file instead, or not at all.
#[tauri::command]
pub(crate) fn discard_image_locally(images: State<'_, LocalImages>, token: String) -> bool {
    images
        .take(&token)
        .is_some_and(|path| std::fs::remove_file(path).is_ok())
}

async fn stage(
    shell: &Shell,
    path: &std::path::Path,
    file_name: &str,
    mime: &str,
    size: usize,
    dest_hash: Option<String>,
) -> Result<String, ShellError> {
    let bytes =
        std::fs::read(path).map_err(|_| ShellError::internal("Could not read the photo"))?;
    let begun = shell
        .link
        .invoke(&BeginAttachmentStage {
            args: BeginAttachmentStageArgs {
                file_name: file_name.to_owned(),
                mime: mime.to_owned(),
                declared_size: size,
                dest_hash,
                is_image: true,
                prepared: true,
            },
        })
        .await?;
    let chunk = begun.chunk_bytes.clamp(1, 256 * 1024);
    let mut offset = 0;
    for part in bytes.chunks(chunk) {
        let appended = shell
            .link
            .invoke(&AppendAttachmentStage {
                args: AppendAttachmentStageArgs {
                    token: begun.token.clone(),
                    offset,
                    data_base64: base64::engine::general_purpose::STANDARD.encode(part),
                },
            })
            .await;
        match appended {
            Ok(written) if written.written == offset + part.len() => offset = written.written,
            failed => {
                let _ = shell
                    .link
                    .invoke(&CancelAttachmentStage {
                        token: begun.token.clone(),
                    })
                    .await;
                return Err(failed
                    .err()
                    .map(ShellError::from)
                    .unwrap_or_else(|| ShellError::internal("The photo could not be staged")));
            }
        }
    }
    Ok(begun.token)
}

/// The host's own words for each refusal (`prepare_image_attachment_stage`).
fn refusal(error: ImageAttachmentError) -> ShellError {
    match error {
        ImageAttachmentError::Animated => ShellError::new(
            "attachment_image_animated",
            "Animated images can be sent as files",
        ),
        ImageAttachmentError::TooLarge => ShellError::new(
            "attachment_image_too_large",
            "This image is too large to resize safely",
        ),
        ImageAttachmentError::CannotMeetProfile => ShellError::new(
            "attachment_image_profile_failed",
            "Could not prepare the selected photo size",
        ),
        ImageAttachmentError::OutputTooLarge => ShellError::new(
            "attachment_too_large",
            "This photo is still over 1 MB at that size. Choose a smaller size.",
        ),
        ImageAttachmentError::Io(_) => {
            ShellError::new("attachment_storage_failed", "Could not prepare the photo")
        }
        ImageAttachmentError::Unsupported | ImageAttachmentError::Codec(_) => ShellError::new(
            "attachment_image_unsupported",
            "This image format can be sent as a file",
        ),
    }
}
