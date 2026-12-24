//! The queue's rules, whichever phone keeps it: one writer at a time, the active identity's items
//! only, and a file no item names is gone.
#[cfg(target_os = "android")]
use super::android as store;
#[cfg(target_os = "ios")]
use super::ios::device as store;
use super::{
    model::{self, Inbox},
    TextShareEdit,
};
use ratspeak_shell::Shell;
use serde_json::{json, Value};
use std::sync::{Mutex, OnceLock};
use tauri::{Emitter, Manager};

static SERIAL: Mutex<()> = Mutex::new(());
static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

pub(super) fn install(app: &tauri::AppHandle) {
    let _ = APP.set(app.clone());
    // The host cannot open this store; it says when drafts must go.
    ratspeak_shell::observe(app, |_, event| {
        if event.name != <ratspeak_messenger::api::events::SharedDraftsForgotten as ratspeak_messenger::api::Event>::NAME {
            return;
        }
        let identity = event
            .payload
            .get("identity")
            .and_then(Value::as_str)
            .map(str::to_owned);
        tauri::async_runtime::spawn_blocking(move || {
            if forget(identity.as_deref()).is_err() {
                tracing::warn!("shared drafts could not be forgotten");
            }
        });
    });
}
pub(super) fn notify() {
    if let Some(app) = APP.get() {
        let _ = app.emit("text_shares_available", ());
    }
}

#[cfg(target_os = "ios")]
pub(super) fn app() -> Option<&'static tauri::AppHandle> {
    APP.get()
}

/// The queue as it is now, with nobody writing to it.
pub(super) fn snapshot() -> Result<Inbox, String> {
    let _serial = SERIAL
        .lock()
        .map_err(|_| "Shared drafts storage is unavailable.")?;
    Inbox::decode(&store::read()?)
}

pub(super) fn transaction<T>(
    edit: impl FnOnce(&mut Inbox) -> Result<T, String>,
) -> Result<T, String> {
    let _serial = SERIAL
        .lock()
        .map_err(|_| "Shared drafts storage is busy. Restart Ratspeak.")?;
    let mut inbox = Inbox::decode(&store::read()?)?;
    prune_files(&inbox)?;
    let result = model::transaction(&mut inbox, edit, store::write);
    // On failed acceptance this removes the uncommitted photo; on discard it
    // removes only this inbox's retired copies. Never remove a live item's data.
    let cleanup = prune_files(&inbox);
    if result.is_ok() {
        cleanup?;
    }
    result
}

fn prune_files(inbox: &Inbox) -> Result<(), String> {
    let ids: Vec<_> = inbox
        .items
        .iter()
        .filter(|i| i.attachment.is_some())
        .map(|i| i.id.as_str())
        .collect();
    store::prune_files(&ids)
}

/// The active identity, once the host serves one that is unlocked.
async fn identity(app: &tauri::AppHandle) -> Result<String, String> {
    let shell = app.state::<Shell>();
    match shell.link.state() {
        ratspeak_shell::HostState::Ready { identity, .. } if identity.locked => {
            return Err("Unlock your identity before sharing.".into());
        }
        ratspeak_shell::HostState::Ready { .. } => {}
        _ => return Err("Wait for identity setup to finish before sharing.".into()),
    }
    shell
        .link
        .invoke(&ratspeak_messenger::api::identity::GetIdentity {})
        .await
        .ok()
        .and_then(|identity| identity.hash)
        .filter(|id| model::valid_hash(id))
        .ok_or_else(|| "Finish identity setup before sharing.".into())
}

/// Which showing of the window asks. An iPhone has the one window, and no activity to replace it.
#[cfg(target_os = "ios")]
fn owner(_expected: Option<&str>) -> Result<String, String> {
    Ok("1".into())
}

#[cfg(target_os = "android")]
fn owner(expected: Option<&str>) -> Result<String, String> {
    crate::android_lifecycle::with_presentation_owner(expected)
        .ok_or_else(|| "Open Ratspeak before using a shared draft.".into())
}

pub(super) async fn list(app: tauri::AppHandle) -> Result<Value, String> {
    let activity = owner(None)?;
    let identity = identity(&app).await?;
    let generation = identity.clone();
    let rows = tokio::task::spawn_blocking(move || {
        #[cfg(target_os = "ios")]
        store::take_in();
        Ok::<_, String>(
            snapshot()?
                .items
                .into_iter()
                .filter(|i| i.identity.as_deref().is_none_or(|id| id == identity))
                .collect::<Vec<_>>(),
        )
    })
    .await
    .map_err(|_| "Shared drafts could not be loaded.")??;
    owner(Some(&activity))?;
    Ok(json!({"items": rows, "activity_generation": activity, "identity_generation": generation}))
}

pub(super) async fn edit(app: tauri::AppHandle, args: TextShareEdit) -> Result<Value, String> {
    let identity = identity(&app).await?;
    if identity != args.identity_generation {
        return Err("The identity changed. Open the shared draft again.".into());
    }
    owner(Some(&args.activity_generation))?;
    #[cfg(target_os = "android")]
    if args.operation == "stage_attachment" {
        let activity = args.activity_generation.clone();
        let result = store::stage_attachment(&app, &identity, &args).await?;
        if let Err(error) = owner(Some(&activity)) {
            if let Some(token) = result["stage"]["token"].as_str() {
                let shell = app.state::<Shell>();
                let _ = shell
                    .link
                    .invoke(&ratspeak_messenger::api::messaging::CancelAttachmentStage {
                        token: token.to_owned(),
                    })
                    .await;
            }
            return Err(error);
        }
        return Ok(result);
    }
    let item =
        tokio::task::spawn_blocking(move || transaction(|inbox| inbox.edit(&identity, &args)))
            .await
            .map_err(|_| "Shared draft operation failed.")??;
    notify();
    Ok(json!({"item": item}))
}

#[cfg(target_os = "ios")]
pub(super) async fn chunk(
    app: tauri::AppHandle,
    id: String,
    offset: u64,
) -> Result<Vec<u8>, String> {
    let identity = identity(&app).await?;
    tokio::task::spawn_blocking(move || {
        snapshot()?
            .items
            .iter()
            .find(|item| item.id == id && item.identity.as_deref() == Some(identity.as_str()))
            .ok_or("This shared draft changed. Open it again.")?;
        store::chunk(&id, offset)
    })
    .await
    .map_err(|_| "What you shared could not be read. Share it again.")?
}

fn forget(identity: Option<&str>) -> Result<(), String> {
    if let Some(identity) = identity {
        transaction(|inbox| {
            let keep: Vec<_> = inbox
                .items
                .iter()
                .filter_map(|i| i.identity.clone())
                .filter(|id| id != identity)
                .collect();
            inbox.prune(&keep);
            Ok(())
        })?;
    } else {
        // Reset is also the recovery path for corrupt/unreadable old data;
        // never require decrypting it before replacing it with an empty inbox.
        let _serial = SERIAL
            .lock()
            .map_err(|_| "Shared drafts cleanup unavailable.")?;
        let encoded = serde_json::to_string(&Inbox::default())
            .map_err(|_| "Shared drafts cleanup failed.")?;
        #[cfg(target_os = "ios")]
        store::drop_arrivals();
        store::write(&encoded)?;
        prune_files(&Inbox::default())?;
    }
    notify();
    Ok(())
}
