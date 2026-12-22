//! Android calls this window's process makes into its own Kotlin: saving a
//! stored file through the system, Ratspeak Core's window, and the class
//! lookups the audio device and shared drafts use.

use std::sync::OnceLock;

use jni::objects::{GlobalRef, JClass, JObject, JValue};

/// This process's JavaVM, from the library's load: Tauri sets up no
/// `ndk_context` here, and this lib's calls into Kotlin need only the VM.
static VM: OnceLock<jni::JavaVM> = OnceLock::new();

#[unsafe(no_mangle)]
pub extern "system" fn JNI_OnLoad(
    vm: jni::JavaVM,
    _reserved: *mut std::ffi::c_void,
) -> jni::sys::jint {
    // SAFETY: the pointer is this process's JavaVM, which outlives the library.
    if let Ok(shell_vm) = unsafe { jni::JavaVM::from_raw(vm.get_java_vm_pointer()) } {
        ratspeak_shell::android_host::set_java_vm(shell_vm);
    }
    if let Ok(vault_vm) = unsafe { jni::JavaVM::from_raw(vm.get_java_vm_pointer()) } {
        ratspeak_host::vault::native::set_java_vm(vault_vm);
    }
    let _ = VM.set(vm);
    jni::sys::JNI_VERSION_1_6
}

const MESSENGER_BRIDGE: &str = "org/ratspeak/android/RatspeakMessengerBridge";

/// Hands a file this process staged to Android's save flow; the answer
/// arrives in the page as `_onAndroidFileSaveResult`.
pub(crate) fn save_stored_file(
    private_path: &std::path::Path,
    file_name: &str,
    mime_type: &str,
    prefer_photos: bool,
    request_id: &str,
) -> bool {
    let Some(private_path) = private_path.to_str() else {
        return false;
    };
    with_android_class(MESSENGER_BRIDGE, |env, class| {
        let private_path = env.new_string(private_path)?;
        let file_name = env.new_string(file_name)?;
        let mime_type = env.new_string(mime_type)?;
        let request_id = env.new_string(request_id)?;
        env.call_static_method(
            class,
            "saveStoredFile",
            "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;ZLjava/lang/String;)Z",
            &[
                JValue::Object(JObject::from(private_path)),
                JValue::Object(JObject::from(file_name)),
                JValue::Object(JObject::from(mime_type)),
                JValue::Bool(u8::from(prefer_photos)),
                JValue::Object(JObject::from(request_id)),
            ],
        )?
        .z()
    })
    .unwrap_or(false)
}

/// Ratspeak Core's window, in its own app.
#[tauri::command]
pub(crate) async fn open_network_app() -> Result<(), ratspeak_shell::ShellError> {
    let opened = with_android_class(MESSENGER_BRIDGE, |env, class| {
        env.call_static_method(class, "openNetworkApp", "()Z", &[])?
            .z()
    })
    .unwrap_or(false);
    if opened {
        Ok(())
    } else {
        Err(ratspeak_shell::ShellError::new(
            "unavailable",
            "Could not open Ratspeak Core",
        ))
    }
}

/// Settings › Shut down, once Ratspeak Core has stopped: this window's task
/// and process go too.
pub(crate) fn finish_and_exit() {
    let _ = with_android_class(MESSENGER_BRIDGE, |env, class| {
        env.call_static_method(class, "shutDown", "()V", &[])?;
        Ok(())
    });
}

/// Calls a class of this package from any thread, through the application's
/// class loader (a native thread's own loader sees only the system classes).
pub(crate) fn with_android_class<F, T>(class_name: &str, call: F) -> Option<T>
where
    F: FnOnce(&jni::JNIEnv, JClass) -> jni::errors::Result<T>,
{
    let vm = VM.get()?;
    let env = vm.attach_current_thread().ok()?;
    let result = load_class(&env, class_name).and_then(|class| call(&env, class));
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
    }
    result.ok()
}

/// A class of this package held for calls many times a second.
pub(crate) fn class_ref(class_name: &str) -> Option<GlobalRef> {
    with_android_class(class_name, |env, class| env.new_global_ref(class))
}

/// This process's JavaVM, once the library has loaded.
pub(crate) fn java_vm() -> Option<&'static jni::JavaVM> {
    VM.get()
}

fn load_class<'a>(env: &jni::JNIEnv<'a>, class_name: &str) -> jni::errors::Result<JClass<'a>> {
    let thread = env.find_class("android/app/ActivityThread")?;
    let app = env
        .call_static_method(
            thread,
            "currentApplication",
            "()Landroid/app/Application;",
            &[],
        )?
        .l()?;
    let loader = env
        .call_method(app, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])?
        .l()?;
    let name = env.new_string(class_name.replace('/', "."))?;
    let class = env
        .call_method(
            loader,
            "loadClass",
            "(Ljava/lang/String;)Ljava/lang/Class;",
            &[JValue::Object(name.into())],
        )?
        .l()?;
    Ok(JClass::from(class))
}
