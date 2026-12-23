//! Android: the queue sealed by the Keystore (`RatspeakTextShares.kt`), and what the Sharesheet delivers.
use super::{
    model::{self, Inbox},
    service::{notify, snapshot, transaction},
    TextShareEdit,
};
use base64::Engine as _;
use jni::objects::{JClass, JString, JValue};
use ratspeak_messenger::api::messaging::{
    AppendAttachmentStage, AppendAttachmentStageArgs, BeginAttachmentStage,
    BeginAttachmentStageArgs, CancelAttachmentStage,
};
use ratspeak_shell::Shell;
use serde_json::{json, Value};
use tauri::Manager;

const CLASS: &str = "org/ratspeak/android/RatspeakTextShares";

pub(super) fn read() -> Result<String, String> {
    crate::android_native::with_android_class(CLASS, |env, class| {
        let value = env
            .call_static_method(class, "read", "()Ljava/lang/String;", &[])?
            .l()?;
        let result = env.get_string(JString::from(value))?.into();
        Ok::<String, jni::errors::Error>(result)
    })
    .ok_or_else(|| "Shared drafts storage is unavailable. Retry after unlocking the device.".into())
}

pub(super) fn write(raw: &str) -> Result<(), String> {
    crate::android_native::with_android_class(CLASS, |env, class| {
        let raw = env.new_string(raw)?;
        env.call_static_method(
            class,
            "write",
            "(Ljava/lang/String;)V",
            &[JValue::Object(raw.into())],
        )?;
        Ok(())
    })
    .ok_or_else(|| "Could not save the shared draft. Check device storage and retry.".into())
}

pub(super) fn prune_files(ids: &[&str]) -> Result<(), String> {
    let ids = serde_json::to_string(ids).map_err(|_| "Shared file cleanup failed.")?;
    crate::android_native::with_android_class(CLASS, |env, class| {
        let ids = env.new_string(ids)?;
        env.call_static_method(
            class,
            "pruneFiles",
            "(Ljava/lang/String;)V",
            &[JValue::Object(ids.into())],
        )?;
        Ok(())
    })
    .ok_or_else(|| "Shared file cleanup failed. Check device storage and retry.".into())
}

/// The photo or file goes to the host's staging in its chunks; a switch since the
/// draft opened makes the host refuse the calls (each names its session).
pub(super) async fn stage_attachment(
    app: &tauri::AppHandle,
    identity: &str,
    args: &TextShareEdit,
) -> Result<Value, String> {
    let (item, file) = {
        let inbox: Inbox = snapshot()?;
        let item = inbox
            .items
            .iter()
            .find(|i| {
                i.id == args.id
                    && i.revision == args.revision
                    && i.identity.as_deref() == Some(identity)
                    && i.recipient.is_some()
            })
            .cloned()
            .ok_or("This shared draft changed. Open it again.")?;
        let file = item
            .attachment
            .clone()
            .ok_or("This shared item has no file.")?;
        (item, file)
    };
    let shell = app.state::<Shell>();
    let stage = shell
        .link
        .invoke(&BeginAttachmentStage {
            args: BeginAttachmentStageArgs {
                file_name: file.name.clone(),
                mime: file.mime.clone(),
                declared_size: file.size,
                dest_hash: None,
                is_image: file.mime.starts_with("image/"),
                prepared: false,
            },
        })
        .await
        .map_err(|_| "Could not attach this. Try sharing it again.")?;
    let token = stage.token.clone();
    let result: Result<(), &str> = async {
        let mut offset = 0;
        for index in 0..file.size.div_ceil(model::CHUNK_BYTES) {
            let (id, size) = (item.id.clone(), file.size);
            let mut bytes = tokio::task::spawn_blocking(move || {
                crate::android_native::with_android_class(CLASS, |env, class| {
                    let id = env.new_string(&id)?;
                    let value = env
                        .call_static_method(
                            class,
                            "readFileChunk",
                            "(Ljava/lang/String;IJ)[B",
                            &[
                                JValue::Object(id.into()),
                                JValue::Int(index as i32),
                                JValue::Long(size as i64),
                            ],
                        )?
                        .l()?;
                    let result = env.convert_byte_array(value.into_inner());
                    env.delete_local_ref(value)?;
                    result
                })
            })
            .await
            .ok()
            .flatten()
            .ok_or("What you shared could not be read. Share it again.")?;
            if bytes.len() != model::CHUNK_BYTES.min(file.size - offset) {
                bytes.fill(0);
                return Err("What you shared is incomplete. Share it again.");
            }
            for part in bytes.chunks(stage.chunk_bytes.max(1)) {
                let data_base64 = base64::engine::general_purpose::STANDARD.encode(part);
                let appended = shell
                    .link
                    .invoke(&AppendAttachmentStage {
                        args: AppendAttachmentStageArgs {
                            token: token.clone(),
                            offset,
                            data_base64,
                        },
                    })
                    .await;
                offset += part.len();
                if appended.is_err() {
                    bytes.fill(0);
                    return Err("Could not attach this. Try sharing it again.");
                }
            }
            bytes.fill(0);
        }
        Ok(())
    }
    .await;
    if let Err(error) = result {
        let _ = shell.link.invoke(&CancelAttachmentStage { token }).await;
        return Err(error.into());
    }
    Ok(
        json!({"item": item, "stage": {"token": token, "name": file.name, "mime": file.mime, "size": file.size}}),
    )
}

#[no_mangle]
pub extern "system" fn Java_org_ratspeak_android_RatspeakTextShares_acceptFile(
    env: jni::JNIEnv,
    _class: JClass,
    id: JString,
    text: JString,
    subject: JString,
    uri: JString,
    mime: JString,
) -> jni::sys::jstring {
    let result = (|| {
        let id: String = env
            .get_string(id)
            .map_err(|_| "Invalid share identifier.")?
            .into();
        let text: String = env
            .get_string(text)
            .map_err(|_| "Invalid shared text.")?
            .into();
        let subject: String = env
            .get_string(subject)
            .map_err(|_| "Invalid shared title.")?
            .into();
        let uri: String = env
            .get_string(uri)
            .map_err(|_| "Invalid shared file.")?
            .into();
        let mime: String = env
            .get_string(mime)
            .map_err(|_| "Invalid shared file type.")?
            .into();
        if !model::valid_hash(&id) {
            return Err("Invalid share identifier.".into());
        }
        transaction(|inbox| {
            // Deduplicate saved-state delivery before reopening a possibly expired URI.
            if inbox.known(&id) {
                return Ok(false);
            }
            let raw = crate::android_native::with_android_class(CLASS, |env, class| {
                let id = env.new_string(&id)?;
                let uri = env.new_string(&uri)?;
                let mime = env.new_string(&mime)?;
                let result = env.call_static_method(class, "copyFile", "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;",
                    &[JValue::Object(id.into()), JValue::Object(uri.into()), JValue::Object(mime.into())])?.l()?;
                Ok::<String, jni::errors::Error>(env.get_string(JString::from(result))?.into())
            }).ok_or("Ratspeak could not read this. Files can be up to 128 MB.")?;
            let file = serde_json::from_str(&raw).map_err(|_| "Invalid shared file metadata.")?;
            inbox.accept_attachment(&id, &text, &subject, file)
        })?;
        Ok::<_, String>(())
    })();
    if result.is_ok() {
        notify();
    }
    env.new_string(result.err().unwrap_or_default())
        .map(|v| v.into_inner())
        .unwrap_or(std::ptr::null_mut())
}

#[no_mangle]
pub extern "system" fn Java_org_ratspeak_android_RatspeakTextShares_accept(
    env: jni::JNIEnv,
    _class: JClass,
    id: JString,
    text: JString,
    subject: JString,
) -> jni::sys::jstring {
    let result = (|| {
        let id: String = env
            .get_string(id)
            .map_err(|_| "Invalid share identifier.")?
            .into();
        let text: String = env
            .get_string(text)
            .map_err(|_| "Invalid shared text.")?
            .into();
        let subject: String = env
            .get_string(subject)
            .map_err(|_| "Invalid shared title.")?
            .into();
        transaction(|inbox| inbox.accept(&id, &text, &subject))?;
        Ok::<_, String>(())
    })();
    if result.is_ok() {
        notify();
    }
    env.new_string(result.err().unwrap_or_default())
        .map(|v| v.into_inner())
        .unwrap_or(std::ptr::null_mut())
}
