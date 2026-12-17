//! `RatspeakAlertService`'s natives, in `:alerts`. Class references are taken
//! on the service's thread, since a native thread's class loader cannot find
//! app classes. The host connection comes from Ratspeak Core's binder
//! (`RatspeakHostClient.openConnection`), fresh for every (re)connect.

use std::os::fd::{FromRawFd, OwnedFd};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::JoinHandle;

use jni::objects::{GlobalRef, JObject, JString, JValue};
use jni::{JNIEnv, JavaVM};
use ratspeak_ipc_client::Endpoint;
use tokio::sync::watch;

use crate::Poster;

const HOST_CLIENT: &str = "org/ratspeak/android/RatspeakHostClient";

struct Running {
    stop: watch::Sender<bool>,
    thread: JoinHandle<()>,
    /// The client and its runtime, once it runs: the notification's Decline and the phone's calls.
    resident: Arc<Mutex<Option<(crate::Resident, tokio::runtime::Handle)>>>,
}

static RUNNING: Mutex<Option<Running>> = Mutex::new(None);

/// Runs `act` on the running client, inside its runtime.
fn with_resident(act: impl FnOnce(&crate::Resident) + Send + 'static) {
    let running = RUNNING.lock().unwrap_or_else(PoisonError::into_inner);
    let Some(resident) = running
        .as_ref()
        .map(|running| Arc::clone(&running.resident))
    else {
        return;
    };
    drop(running);
    let Some((resident, runtime)) = resident
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone()
    else {
        return;
    };
    runtime.spawn(async move { act(&resident) });
}

struct Kotlin {
    vm: JavaVM,
    class: GlobalRef,
}

impl Kotlin {
    fn call(&self, method: &str, signature: &str, args: &[JValue]) {
        let Ok(env) = self.vm.attach_current_thread() else {
            return;
        };
        if env
            .call_static_method(&self.class, method, signature, args)
            .is_err()
        {
            let _ = env.exception_clear();
        }
    }
}

impl Poster for Kotlin {
    fn post(&self, payload: String) {
        let Ok(env) = self.vm.attach_current_thread() else {
            return;
        };
        let Ok(payload) = env.new_string(payload) else {
            return;
        };
        // Kotlin's result: 0 posted, 1 no permission, 2 unreadable, 3 failed.
        let code = env
            .call_static_method(
                &self.class,
                "post",
                "(Ljava/lang/String;)I",
                &[JValue::Object(payload.into())],
            )
            .and_then(|code| code.i());
        match code {
            Ok(0) => tracing::info!(reason = "posted", "alert posted"),
            Ok(1) => tracing::info!(reason = "permission", "alert skipped"),
            Ok(code) => tracing::warn!(reason = "delivery_failed", code, "alert skipped"),
            Err(_) => {
                let _ = env.exception_clear();
                tracing::warn!(reason = "delivery_failed", "alert skipped");
            }
        }
    }

    fn withdraw(&self, id: i32) {
        self.call("withdraw", "(I)V", &[JValue::Int(id)]);
    }

    fn withdraw_all(&self) {
        self.call("withdrawAll", "()V", &[]);
    }

    fn ring(&self, id: i32) {
        self.call("ring", "(I)V", &[JValue::Int(id)]);
    }

    fn hide(&self, id: i32) {
        self.call("hide", "(I)V", &[JValue::Int(id)]);
    }
}

/// Once per process: each connect asks the network's service for a new
/// socket, on the blocking thread the transport runs it on.
fn install_connector(env: &JNIEnv) -> jni::errors::Result<()> {
    let vm = env.get_java_vm()?;
    let client = env.new_global_ref(env.find_class(HOST_CLIENT)?)?;
    ratspeak_ipc_client::set_handoff_connector(Box::new(move || {
        let env = vm.attach_current_thread().map_err(std::io::Error::other)?;
        let fd = env
            .call_static_method(&client, "openConnection", "()I", &[])
            .and_then(|value| value.i());
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
        }
        match fd {
            // SAFETY: a descriptor detached from its ParcelFileDescriptor, now ours alone.
            Ok(fd) if fd >= 0 => Ok(unsafe { OwnedFd::from_raw_fd(fd) }),
            _ => Err(std::io::Error::new(
                std::io::ErrorKind::NotConnected,
                "Ratspeak Core is not serving",
            )),
        }
    }));
    Ok(())
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_org_ratspeak_android_RatspeakAlertService_nativeStart(
    env: JNIEnv,
    this: JObject,
    app_version: JString,
    data_dir: JString,
) {
    let mut running = RUNNING.lock().unwrap_or_else(PoisonError::into_inner);
    if running.is_some() {
        return;
    }
    // logcat as `Ratspeak-alerts`, behind the shared allow-list, as every Ratspeak process.
    let _ = ratspeak_diagnostics::init("alerts");
    let started = (|| -> jni::errors::Result<Running> {
        let app_version: String = env.get_string(app_version)?.into();
        let data_dir: String = env.get_string(data_dir)?.into();
        let data_dir = Some(std::path::PathBuf::from(data_dir)).filter(|dir| dir.is_absolute());
        install_connector(&env)?;
        let class = env.get_object_class(this)?;
        let kotlin = Kotlin {
            vm: env.get_java_vm()?,
            class: env.new_global_ref(class)?,
        };
        let (stop, stopped) = watch::channel(false);
        let resident = Arc::new(Mutex::new(None));
        let slot = Arc::clone(&resident);
        let thread = std::thread::Builder::new()
            .name("ratspeak-alerts".into())
            .spawn(move || {
                let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                else {
                    return;
                };
                let poster: Arc<dyn Poster> = Arc::new(kotlin);
                let (ready, started) = tokio::sync::oneshot::channel();
                let handle = runtime.handle().clone();
                runtime.spawn(async move {
                    if let Ok(resident) = started.await {
                        *slot.lock().unwrap_or_else(PoisonError::into_inner) =
                            Some((resident, handle));
                    }
                });
                runtime.block_on(crate::run(
                    Endpoint::Handoff,
                    &app_version,
                    data_dir,
                    poster,
                    ready,
                    stopped,
                ));
            })
            .map_err(|_| jni::errors::Error::JavaException)?;
        Ok(Running {
            stop,
            thread,
            resident,
        })
    })();
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
    }
    if let Ok(started) = started {
        *running = Some(started);
    }
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_org_ratspeak_android_RatspeakAlertService_nativeStop(
    _env: JNIEnv,
    _this: JObject,
) {
    let Some(running) = RUNNING
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .take()
    else {
        return;
    };
    let _ = running.stop.send(true);
    let _ = running.thread.join();
}

/// The call notification's Decline (`RatspeakCallActionReceiver`, in `:alerts`).
#[unsafe(no_mangle)]
pub extern "system" fn Java_org_ratspeak_android_RatspeakAlertService_nativeDecline(
    env: JNIEnv,
    _class: JObject,
    link_id: JString,
) {
    let link_id: Option<String> = env.get_string(link_id).ok().map(Into::into);
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
    }
    if let Some(link_id) = link_id {
        with_resident(move |resident| resident.decline(&link_id));
    }
}

/// Whether the phone is on a call that is not Ratspeak's (`RatspeakOtherCalls`).
#[unsafe(no_mangle)]
pub extern "system" fn Java_org_ratspeak_android_RatspeakAlertService_nativeOtherCall(
    _env: JNIEnv,
    _class: JObject,
    active: jni::sys::jboolean,
) {
    let active = active != 0;
    with_resident(move |resident| resident.other_call(active));
}

/// A counted message alert swiped away (`RatspeakAlertDismissReceiver`): its count starts over.
#[unsafe(no_mangle)]
pub extern "system" fn Java_org_ratspeak_android_RatspeakAlertService_nativeDismissed(
    _env: JNIEnv,
    _class: JObject,
    id: jni::sys::jint,
) {
    with_resident(move |resident| resident.dismissed(id));
}
