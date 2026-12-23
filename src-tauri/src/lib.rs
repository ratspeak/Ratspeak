// Android's alerts come from `:alerts` and iOS's from Ratspeak Core.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod alerts;
#[cfg(any(target_os = "android", test))]
mod android_audio;
#[cfg(any(target_os = "android", test))]
mod android_calls;
#[cfg(any(target_os = "android", test))]
mod android_client;
#[cfg(any(target_os = "android", test))]
mod android_lifecycle;
#[cfg(target_os = "android")]
mod android_native;
#[cfg(target_os = "android")]
mod android_standalone;
#[cfg(any(target_os = "android", target_os = "ios", test))]
mod audio_device;
mod channel_deep_link;
mod channel_links;
#[cfg(target_os = "linux")]
mod clipboard_image;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod close_button;
#[cfg(target_os = "windows")]
mod close_prompt;
mod core_off;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod diagnostic_log;
mod hide_callers;
#[cfg(any(target_os = "ios", test))]
mod ios_alerts;
#[cfg(any(target_os = "ios", test))]
mod ios_audio;
#[cfg(any(target_os = "ios", test))]
mod ios_calls;
#[cfg(any(target_os = "ios", test))]
mod ios_client;
#[cfg(target_os = "ios")]
mod ios_standalone;
mod link_hold;
#[cfg(target_os = "ios")]
mod local_image;
mod login_item;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod network_app;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod network_autostart;
mod paper_deep_link;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod preferences;
#[cfg(any(not(target_os = "android"), test))]
mod profile;
#[cfg(not(target_os = "ios"))]
mod shut_down;
// A POSIX lock: Android uses it, Unix tests cover it.
#[cfg(any(target_os = "android", all(test, unix)))]
mod standalone_lock;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod stored_attachment;
#[cfg(any(target_os = "android", target_os = "ios", test))]
mod text_share;

pub(crate) const PRODUCT_NAME: &str = ratspeak_messenger::alerts::PRODUCT_NAME;

use ratspeak_ipc_client::CallReply;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use ratspeak_shell::ClientKind;
use ratspeak_shell::{Shell, ShellError};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::webview::DownloadEvent;
use tauri::Manager;

/// PINs pass through this process; freed memory keeps none of them.
#[global_allocator]
static ALLOCATOR: ratspeak_shell::ZeroizingAllocator =
    ratspeak_shell::ZeroizingAllocator(std::alloc::System);

#[cfg(all(
    not(any(target_os = "android", target_os = "ios")),
    not(target_os = "macos")
))]
const TRAY_SHOW_ID: &str = "ratspeak_tray_show";
#[cfg(all(
    not(any(target_os = "android", target_os = "ios")),
    not(target_os = "macos")
))]
const TRAY_QUIT_ID: &str = "ratspeak_tray_quit";
#[cfg(all(
    not(any(target_os = "android", target_os = "ios")),
    not(target_os = "macos")
))]
const TRAY_ID: &str = "ratspeak";

/// The messenger's own display version, from its release tag or `VERSION`
/// (embedded by build.rs); Ratspeak Core has its own.
fn display_version() -> &'static str {
    ratspeak_shell::version::from_build(
        option_env!("RATSPEAK_DISPLAY_VERSION"),
        env!("CARGO_PKG_VERSION"),
    )
}

#[cfg(test)]
mod display_version_tests {
    #[test]
    fn the_messenger_reports_its_own_version() {
        assert_eq!(
            super::display_version(),
            include_str!("../../VERSION").trim()
        );
    }
}

#[cfg(any(target_os = "android", target_os = "ios", test))]
const fn mobile_webview_devtools_enabled(debug_build: bool, explicit_opt_in: bool) -> bool {
    debug_build || explicit_opt_in
}

#[cfg(test)]
mod mobile_webview_devtools_tests {
    use super::mobile_webview_devtools_enabled;

    #[test]
    fn release_inspection_requires_explicit_diagnostics_but_debug_builds_keep_it() {
        assert!(!mobile_webview_devtools_enabled(false, false));
        assert!(mobile_webview_devtools_enabled(false, true));
        assert!(mobile_webview_devtools_enabled(true, false));
        assert!(mobile_webview_devtools_enabled(true, true));
    }
}

/// The window shows only the app's own document; links leave through `open_external_url`.
fn is_app_navigation(url: &tauri::Url) -> bool {
    is_app_url(url, cfg!(any(target_os = "windows", target_os = "android")))
}

/// Tauri serves the app at `http://tauri.localhost` on Windows and Android, else at `tauri://localhost`.
fn is_app_url(url: &tauri::Url, http_origin: bool) -> bool {
    if url.scheme() == "blob" {
        // Downloads are object URLs the page made, so their origin is the app's.
        return tauri::Url::parse(url.path())
            .is_ok_and(|inner| inner.scheme() != "blob" && is_app_url(&inner, http_origin));
    }
    let (scheme, host) = if http_origin {
        ("http", "tauri.localhost")
    } else {
        ("tauri", "localhost")
    };
    url.scheme() == scheme
        && url.host_str() == Some(host)
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
}

#[cfg(test)]
mod navigation_tests {
    use super::{is_app_navigation, is_app_url};

    fn url(text: &str) -> tauri::Url {
        text.parse().expect(text)
    }

    #[test]
    fn only_the_apps_own_origin_loads() {
        for http_origin in [false, true] {
            let own = if http_origin {
                "http://tauri.localhost"
            } else {
                "tauri://localhost"
            };
            let other = if http_origin {
                "tauri://localhost"
            } else {
                "http://tauri.localhost"
            };
            for allowed in [
                format!("{own}/"),
                format!("{own}/index.html#peers"),
                format!("blob:{own}/7d1c6b1e-0b1a-4c38-9a53-8d3f3c0d5e21"),
            ] {
                assert!(is_app_url(&url(&allowed), http_origin), "{allowed}");
            }
            for denied in [
                format!("{other}/"),
                format!("blob:{other}/x"),
                format!("blob:blob:{own}/x"),
                "https://tauri.localhost/".into(),
                "http://tauri.localhost:8080/".into(),
                "tauri://localhost:1/".into(),
                "tauri://user@localhost/".into(),
                "http://tauri.localhost.evil.example/".into(),
                "https://example.com/".into(),
                "blob:https://example.com/x".into(),
                "file:///etc/passwd".into(),
                "data:text/html,<p>x".into(),
                "about:blank".into(),
                "lxm://abc".into(),
                "javascript:alert(1)".into(),
            ] {
                assert!(!is_app_url(&url(&denied), http_origin), "{denied}");
            }
        }
    }

    #[test]
    fn this_platform_allows_the_document_tauri_serves() {
        let own = if cfg!(any(target_os = "windows", target_os = "android")) {
            "http://tauri.localhost/index.html"
        } else {
            "tauri://localhost/index.html"
        };
        assert!(is_app_navigation(&url(own)));
        assert!(!is_app_navigation(&url("https://example.com/")));
    }
}

/// Build the same application document for cold start and Android reattachment.
fn main_window_builder(
    handle: &tauri::AppHandle,
) -> tauri::WebviewWindowBuilder<'_, tauri::Wry, tauri::AppHandle> {
    let platform_script = if cfg!(target_os = "ios") {
        // The page releases the hold once it knows whether a call link opened it (`lxmf.js`).
        "window.__RATSPEAK_MOBILE__ = true; window.__RATSPEAK_IOS__ = true; \
         document.documentElement.classList.add('rs-boot-hold');"
    } else if cfg!(target_os = "android") {
        "window.__RATSPEAK_MOBILE__ = true;"
    } else if cfg!(any(target_os = "windows", target_os = "macos")) {
        "window.__RATSPEAK_DESKTOP__ = true; window.__RATSPEAK_NATIVE_THEME_AUTO__ = true;"
    } else {
        // GTK/Tao's None means light rather than removing an override.
        "window.__RATSPEAK_DESKTOP__ = true; window.__RATSPEAK_NATIVE_THEME_AUTO__ = false;"
    };
    let diagnostics_script = if ratspeak_diagnostics::diagnostics_enabled() {
        "window.__RATSPEAK_DIAGNOSTICS__ = true;"
    } else {
        ""
    };
    let window = tauri::WebviewWindowBuilder::new(
        handle,
        "main",
        tauri::WebviewUrl::App("index.html".into()),
    )
    .initialization_script(format!("{platform_script}{diagnostics_script}"))
    .on_navigation(is_app_navigation);
    // A force-click preview would fetch a peer's link without the leaving-app warning.
    #[cfg(target_os = "macos")]
    let window = window.allow_link_preview(false);
    // The devtools Cargo feature is needed for desktop field diagnostics, but
    // leaves inspection enabled by default on mobile too. Set the mobile policy
    // explicitly for every window, including Android session reattachment.
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let window = window.devtools(mobile_webview_devtools_enabled(
        cfg!(debug_assertions),
        ratspeak_diagnostics::diagnostics_enabled(),
    ));
    window
}

#[cfg(target_os = "linux")]
fn webkit_runtime_version() -> (u32, u32) {
    extern "C" {
        fn webkit_get_major_version() -> std::os::raw::c_uint;
        fn webkit_get_minor_version() -> std::os::raw::c_uint;
    }
    // Plain version getters on the already-linked libwebkit2gtk; safe pre-gtk_init.
    unsafe { (webkit_get_major_version(), webkit_get_minor_version()) }
}

/// WEBKIT_DISABLE_DMABUF_RENDERER selects the legacy (working) renderer only on
/// WebKitGTK < 2.46. From 2.46 (Skia) it empties the buffer-transport mode and
/// disables hardware acceleration outright — a silent CPU downgrade that can
/// render nothing at all (smithay compositors, NixOS). Gate on runtime version:
/// pre-2.46 stacks keep the blank-window workaround, modern WebKit keeps GPU.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn should_disable_webkit_dmabuf(
    webkit_version: (u32, u32),
    wayland_session: bool,
    opted_out: bool,
    env_already_set: bool,
) -> bool {
    wayland_session && !opted_out && !env_already_set && webkit_version < (2, 46)
}

fn apply_linux_webkit_rendering_workarounds() -> bool {
    #[cfg(target_os = "linux")]
    {
        let session = ratspeak_shell::window_prefs::detect_session_env();
        if should_disable_webkit_dmabuf(
            webkit_runtime_version(),
            session.wayland_session,
            ratspeak_diagnostics::env_flag("RATSPEAK_DISABLE_WEBKIT_DMABUF_WORKAROUND"),
            std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_some(),
        ) {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
            return true;
        }
        false
    }
    #[cfg(not(target_os = "linux"))]
    false
}

/// `--webview-diag`: print the rendering environment and exit. Makes gray-window
/// reports self-serve without a rebuild.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn print_webview_diagnostics() {
    eprintln!(
        "Ratspeak webview diagnostics (v{}, {})",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS
    );
    #[cfg(target_os = "linux")]
    {
        let (major, minor) = webkit_runtime_version();
        eprintln!("webkitgtk_runtime: {major}.{minor}");
        let session = ratspeak_shell::window_prefs::detect_session_env();
        eprintln!(
            "wayland_session: {}  tiling_compositor: {}",
            session.wayland_session, session.tiling_compositor
        );
        for var in [
            "XDG_SESSION_TYPE",
            "XDG_CURRENT_DESKTOP",
            "XDG_SESSION_DESKTOP",
            "GDK_BACKEND",
        ] {
            eprintln!("{var}: {}", std::env::var(var).unwrap_or_default());
        }
        for var in [
            "WAYLAND_DISPLAY",
            "DISPLAY",
            "APPIMAGE",
            "SWAYSOCK",
            "HYPRLAND_INSTANCE_SIGNATURE",
            "NIRI_SOCKET",
            "WAYFIRE_SOCKET",
        ] {
            eprintln!("{var}_present: {}", std::env::var_os(var).is_some());
        }
        let applied = apply_linux_webkit_rendering_workarounds();
        eprintln!("dmabuf_workaround_applied: {applied}");
        for var in [
            "WEBKIT_DISABLE_DMABUF_RENDERER",
            "WEBKIT_DISABLE_COMPOSITING_MODE",
        ] {
            eprintln!("{var}: {}", std::env::var(var).unwrap_or_default());
        }
        eprintln!(
            "decorations_auto_resolution: {}",
            ratspeak_shell::window_prefs::resolve_window_decorations(
                ratspeak_shell::window_prefs::DecorationsPref::Auto,
                session
            )
        );
    }
}

/// How long a starting window waits for host-owned settings before it opens
/// with defaults.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const HOST_SETTINGS_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(1);

/// Settings the window needs before it exists (decorations, developer mode).
/// `Null` when the host is absent, mismatched or slower than the timeout.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn host_app_settings(app: &tauri::AppHandle) -> serde_json::Value {
    let link = app.state::<Shell>().link.clone();
    let settings = tauri::async_runtime::block_on(async move {
        let settings = async {
            let mut state = link.subscribe_state();
            let _ = state
                .wait_for(|state| *state != ratspeak_shell::HostState::Connecting)
                .await;
            link.call("api_app_settings", serde_json::Value::Null).await
        };
        tokio::time::timeout(HOST_SETTINGS_TIMEOUT, settings).await
    });
    match settings {
        Ok(Ok(CallReply::Json(settings))) => settings,
        _ => serde_json::Value::Null,
    }
}

/// Window decorations preference (auto/on/off). The host persists it for
/// every app; each app re-applies it live to its own window on Linux.
#[tauri::command]
async fn set_window_decorations(
    app: tauri::AppHandle,
    shell: tauri::State<'_, Shell>,
    mode: String,
) -> Result<serde_json::Value, ShellError> {
    let reply = shell
        .link
        .call(
            "set_window_decorations_setting",
            serde_json::json!({ "mode": mode }),
        )
        .await?;
    let CallReply::Json(mut reply) = reply else {
        return Err(ShellError::internal(
            "window decorations reply was not JSON",
        ));
    };

    #[cfg(target_os = "linux")]
    let restart_required = app.get_webview_window("main").is_some_and(|window| {
        ratspeak_shell::window_prefs::apply_live(&window, reply["window_decorations"].as_str())
    });
    #[cfg(not(target_os = "linux"))]
    let restart_required = {
        let _ = &app;
        false
    };
    reply["restart_required"] = serde_json::json!(restart_required);

    Ok(reply)
}

fn validate_http_url(raw: &str) -> Result<String, String> {
    let parsed = url::Url::parse(raw.trim()).map_err(|_| "Invalid URL".to_string())?;
    match parsed.scheme() {
        "http" | "https" => Ok(parsed.into()),
        _ => Err("Only http and https links can be opened".into()),
    }
}

fn encode_mailto_query_component(value: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut encoded = String::with_capacity(value.len());
    for &byte in value.as_bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            encoded.push(char::from(byte));
        } else {
            encoded.push('%');
            encoded.push(char::from(HEX[usize::from(byte >> 4)]));
            encoded.push(char::from(HEX[usize::from(byte & 0x0f)]));
        }
    }
    encoded
}

#[cfg(test)]
mod mailto_tests {
    use super::encode_mailto_query_component;

    #[test]
    fn mailto_query_uses_rfc3986_spaces_and_utf8() {
        assert_eq!(
            encode_mailto_query_component("Ratspeak privacy request"),
            "Ratspeak%20privacy%20request"
        );
        assert_eq!(
            encode_mailto_query_component("a+b&c\nü"),
            "a%2Bb%26c%0A%C3%BC"
        );
    }
}

/// The unread count the sidebar shows, on the app icon (macOS Dock, Linux
/// launchers that show one); the page sends it on each change.
#[tauri::command]
fn set_unread_badge(app: tauri::AppHandle, count: u64) {
    ratspeak_shell::badge::set_unread(&app, count);
}

#[tauri::command]
async fn open_external_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let clean = validate_http_url(&url)?;
    open_platform_url(app, clean).await
}

#[tauri::command]
async fn open_support_email(
    app: tauri::AppHandle,
    subject: String,
    body: String,
) -> Result<(), String> {
    let subject = subject.trim();
    if subject.is_empty() || subject.len() > 180 || body.len() > 8_000 {
        return Err("Invalid support email".into());
    }
    if subject
        .chars()
        .any(|character| matches!(character, '\r' | '\n' | '\0'))
        || body.contains('\0')
    {
        return Err("Invalid support email".into());
    }
    // `application/x-www-form-urlencoded` encodes spaces as `+`, but several
    // mobile mail clients treat `+` literally in a mailto URI. RFC 3986
    // percent-encoding keeps the visible draft subject correct everywhere.
    let query = format!(
        "subject={}&body={}",
        encode_mailto_query_component(subject),
        encode_mailto_query_component(&body)
    );
    open_platform_url(app, format!("mailto:mail@ratspeak.org?{query}")).await
}

async fn open_platform_url(app: tauri::AppHandle, clean: String) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        use std::time::Duration;

        let (tx, rx) = std::sync::mpsc::channel();
        app.run_on_main_thread(move || {
            open_external_url_ios(&clean, tx);
        })
        .map_err(|error| format!("Could not open link: {error}"))?;

        tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(15)))
            .await
            .map_err(|error| format!("Link task failed: {error}"))?
            .map_err(|_| "Timed out while opening the link".to_string())?
    }

    #[cfg(target_os = "android")]
    {
        let _ = (app, clean);
        Err("Android links are opened through the native WebView bridge".into())
    }

    #[cfg(all(
        not(any(target_os = "android", target_os = "ios")),
        target_os = "macos"
    ))]
    {
        let _ = app;
        std::process::Command::new("open")
            .arg(&clean)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Failed to open link: {e}"))
    }

    #[cfg(all(
        not(any(target_os = "android", target_os = "ios")),
        target_os = "windows"
    ))]
    {
        let _ = app;
        shell_open(clean);
        Ok(())
    }

    #[cfg(all(
        not(any(target_os = "android", target_os = "ios")),
        not(any(target_os = "macos", target_os = "windows"))
    ))]
    {
        let _ = app;
        let mut command = std::process::Command::new("xdg-open");
        #[cfg(target_os = "linux")]
        ratspeak_shell::appimage::clean_env(&mut command);
        command
            .arg(&clean)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Failed to open link: {e}"))
    }
}

/// Ratspeak's agreement, then Start at login's default, held until now as
/// Ratspeak Core holds its own.
#[tauri::command]
fn accept_agreement(
    app: tauri::AppHandle,
    documents: serde_json::Value,
) -> Result<serde_json::Value, ShellError> {
    let accepted = ratspeak_shell::agreement::accept_agreement(app.clone(), documents)?;
    apply_login_default(&app);
    Ok(accepted)
}

fn apply_login_default(app: &tauri::AppHandle) {
    if let Some(marker) = app
        .path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join(ratspeak_shell::autostart::DEFAULT_MARKER))
    {
        tauri::async_runtime::spawn(async move {
            login_item::apply_default(&marker).await;
        });
    }
}

/// The Start menu shortcut's AppUserModelID (the bundle identifier), so the
/// taskbar and alerts know this process as the installed app however it started.
#[cfg(target_os = "windows")]
fn set_app_user_model_id(id: &str) {
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn SetCurrentProcessExplicitAppUserModelID(id: *const u16) -> i32;
    }
    let id: Vec<u16> = id.encode_utf16().chain([0]).collect();
    // SAFETY: a NUL-terminated string, copied by the call.
    if unsafe { SetCurrentProcessExplicitAppUserModelID(id.as_ptr()) } < 0 {
        tracing::warn!(reason = "app_user_model_id", "could not name the process");
    }
}

/// The shell opens it as Explorer would: `rundll32 url.dll` cuts a long
/// `mailto:` short. On a thread of its own, as a handler may be slow or need COM.
#[cfg(target_os = "windows")]
fn shell_open(url: String) {
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};

    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ShellExecuteW(
            window: *mut c_void,
            operation: *const u16,
            file: *const u16,
            parameters: *const u16,
            directory: *const u16,
            show: i32,
        ) -> *mut c_void;
    }
    #[link(name = "ole32")]
    unsafe extern "system" {
        fn CoInitializeEx(reserved: *const c_void, model: u32) -> i32;
        fn CoUninitialize();
    }
    const COINIT_APARTMENTTHREADED: u32 = 0x2;
    const COINIT_DISABLE_OLE1DDE: u32 = 0x4;
    const SW_SHOWNORMAL: i32 = 1;

    std::thread::spawn(move || {
        let wide = |text: &str| text.encode_utf16().chain([0]).collect::<Vec<u16>>();
        let (operation, file) = (wide("open"), wide(&url));
        // SAFETY: NUL-terminated strings that outlive the call; COM is
        // initialized and uninitialized on this thread alone.
        let opened = unsafe {
            let com =
                CoInitializeEx(null(), COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) >= 0;
            let result = ShellExecuteW(
                null_mut(),
                operation.as_ptr(),
                file.as_ptr(),
                null(),
                null(),
                SW_SHOWNORMAL,
            ) as isize;
            if com {
                CoUninitialize();
            }
            result > 32
        };
        if !opened {
            tracing::warn!(reason = "shell_execute_failed", "could not open a link");
        }
    });
}

#[cfg(target_os = "ios")]
fn open_external_url_ios(url: &str, reply: std::sync::mpsc::Sender<Result<(), String>>) {
    use block2::RcBlock;
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use std::ffi::CString;

    unsafe {
        let Some(ns_string_class) = AnyClass::get(c"NSString") else {
            let _ = reply.send(Err("NSString class not found".to_string()));
            return;
        };
        let Some(ns_url_class) = AnyClass::get(c"NSURL") else {
            let _ = reply.send(Err("NSURL class not found".to_string()));
            return;
        };
        let Some(ns_dictionary_class) = AnyClass::get(c"NSDictionary") else {
            let _ = reply.send(Err("NSDictionary class not found".to_string()));
            return;
        };
        let Some(ui_app_class) = AnyClass::get(c"UIApplication") else {
            let _ = reply.send(Err("UIApplication class not found".to_string()));
            return;
        };
        let Ok(c_url) = CString::new(url) else {
            let _ = reply.send(Err("Invalid URL".to_string()));
            return;
        };
        let ns_string: *mut AnyObject =
            msg_send![ns_string_class, stringWithUTF8String: c_url.as_ptr()];
        let ns_url: *mut AnyObject = msg_send![ns_url_class, URLWithString: ns_string];
        if ns_url.is_null() {
            let _ = reply.send(Err("Invalid URL".into()));
            return;
        }
        let app: *mut AnyObject = msg_send![ui_app_class, sharedApplication];
        if app.is_null() {
            let _ = reply.send(Err("UIApplication unavailable".into()));
            return;
        }
        let options: *mut AnyObject = msg_send![ns_dictionary_class, dictionary];
        if options.is_null() {
            let _ = reply.send(Err("Could not prepare link options".into()));
            return;
        }

        // No `canOpenURL` gate: it answers NO for schemes missing from
        // `LSApplicationQueriesSchemes`, and this completion already says whether
        // iOS handed the URL to an app. Retain the block until UIKit invokes it.
        let completion = RcBlock::new(move |opened: Bool| {
            let result = if opened.as_bool() {
                Ok(())
            } else {
                Err("No application can open this link".into())
            };
            let _ = reply.send(result);
        });
        let _: () = msg_send![
            app,
            openURL: ns_url,
            options: options,
            completionHandler: &*completion
        ];
        std::mem::forget(completion);
    }
}

#[tauri::command]
async fn open_mobile_app_settings(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        open_platform_url(app, "app-settings:".to_string()).await
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = app;
        Err("Mobile app settings are unavailable on this platform".to_string())
    }
}

// Async, so Photos' blocking save and its prompt never run on the main thread.
#[tauri::command]
async fn save_image_to_photos(
    filename: String,
    mime: String,
    data_base64: String,
) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        let _ = filename;
        tauri::async_runtime::spawn_blocking(move || save_image_to_photos_ios(&mime, &data_base64))
            .await
            .map_err(|_| "Could not save image to Photos".to_string())?
    }

    #[cfg(not(target_os = "ios"))]
    {
        let _ = (filename, mime, data_base64);
        Err("Native photo saving is only implemented on iOS through this command".into())
    }
}

/// A request id names one file in this process's cache.
#[cfg(any(target_os = "android", target_os = "ios"))]
fn native_save_request(request_id: &str) -> Result<(), String> {
    if request_id.len() > 128
        || request_id.is_empty()
        || !request_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
    {
        return Err("Invalid native save request".into());
    }
    Ok(())
}

/// Android: the host streams the file into this process's cache, and the
/// system's save flow takes it from there.
#[cfg(target_os = "android")]
#[tauri::command]
async fn save_stored_attachment_native(
    app: tauri::AppHandle,
    shell: tauri::State<'_, ratspeak_shell::Shell>,
    stored_name: String,
    prefer_photos: bool,
    request_id: String,
) -> Result<String, String> {
    native_save_request(&request_id)?;
    let unavailable = |_| "Stored attachment is unavailable".to_string();
    let metadata = ratspeak_messenger::files::metadata(&shell.link, &stored_name)
        .await
        .map_err(unavailable)?;
    let filename = ratspeak_messenger::files::suggested_name(&metadata).to_owned();
    let exports = app
        .path()
        .app_cache_dir()
        .map_err(|_| "Stored attachment is unavailable".to_string())?
        .join("exports");
    tokio::fs::create_dir_all(&exports)
        .await
        .map_err(|_| "Stored attachment is unavailable".to_string())?;
    let path = exports.join(&request_id);
    ratspeak_messenger::files::save(&shell.link, &stored_name, &metadata, &path)
        .await
        .map_err(unavailable)?;
    if android_native::save_stored_file(
        &path,
        &filename,
        &metadata.mime,
        prefer_photos,
        &request_id,
    ) {
        Ok("pending".into())
    } else {
        let _ = tokio::fs::remove_file(&path).await;
        Ok("unsupported".into())
    }
}

/// iOS: the host streams the file into this process's temporary folder,
/// under its own name, and Photos or the system's exporter takes it from there.
#[cfg(target_os = "ios")]
#[tauri::command]
async fn save_stored_attachment_native(
    app: tauri::AppHandle,
    shell: tauri::State<'_, ratspeak_shell::Shell>,
    stored_name: String,
    prefer_photos: bool,
    request_id: String,
) -> Result<String, String> {
    native_save_request(&request_id)?;
    let unavailable = |_| "Stored attachment is unavailable".to_string();
    let metadata = ratspeak_messenger::files::metadata(&shell.link, &stored_name)
        .await
        .map_err(unavailable)?;
    let path = prepare_file_export_ios(ratspeak_messenger::files::suggested_name(&metadata))?;
    ratspeak_messenger::files::save(&shell.link, &stored_name, &metadata, &path)
        .await
        .map_err(unavailable)?;
    if prefer_photos && metadata.mime.starts_with("image/") {
        let saved = tauri::async_runtime::spawn_blocking(move || {
            let saved = save_image_file_to_photos_ios(&path);
            if let Some(folder) = path.parent() {
                let _ = std::fs::remove_dir_all(folder);
            }
            saved
        })
        .await
        .map_err(|_| "Could not save image to Photos".to_string())?;
        saved?;
        return Ok("complete".into());
    }
    // The exporter copies the file once a place is picked; exports go after a day.
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(present_file_export_ios(&path));
    })
    .map_err(|error| format!("Could not open the file exporter: {error}"))?;
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(std::time::Duration::from_secs(10))
    })
    .await
    .map_err(|_| "File exporter task failed".to_string())?
    .map_err(|_| "File exporter did not open".to_string())??;
    Ok("complete".into())
}

/// Whether the microphone may record, and whether the system asked the user
/// for this answer.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
struct MicrophonePermission {
    granted: bool,
    asked: bool,
}

/// iOS asks in this process. On desktop the host records calls and voice
/// messages, so the page asks it (`voice_microphone_access`) instead.
#[tauri::command]
async fn request_microphone_permission(
    _app: tauri::AppHandle,
) -> Result<MicrophonePermission, String> {
    #[cfg(target_os = "ios")]
    {
        use std::time::Duration;

        let (tx, rx) = std::sync::mpsc::channel();
        _app.run_on_main_thread(move || request_microphone_permission_apple(tx))
            .map_err(|e| format!("Could not start microphone permission request: {e}"))?;

        tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(120)))
            .await
            .map_err(|e| format!("Microphone permission task failed: {e}"))?
            .map_err(|_| "Timed out waiting for microphone permission".to_string())?
    }

    #[cfg(not(target_os = "ios"))]
    {
        Ok(MicrophonePermission {
            granted: true,
            asked: false,
        })
    }
}

#[cfg(target_os = "ios")]
#[link(name = "AVFoundation", kind = "framework")]
unsafe extern "C" {}

#[cfg(target_os = "ios")]
fn request_microphone_permission_apple(
    reply: std::sync::mpsc::Sender<Result<MicrophonePermission, String>>,
) {
    use block2::RcBlock;
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject, Bool};

    const AV_AUTHORIZATION_STATUS_NOT_DETERMINED: isize = 0;
    const AV_AUTHORIZATION_STATUS_RESTRICTED: isize = 1;
    const AV_AUTHORIZATION_STATUS_DENIED: isize = 2;
    const AV_AUTHORIZATION_STATUS_AUTHORIZED: isize = 3;

    unsafe {
        let Some(capture_device_class) = AnyClass::get(c"AVCaptureDevice") else {
            let _ = reply.send(Err("AVCaptureDevice class not found".to_string()));
            return;
        };
        let Some(ns_string_class) = AnyClass::get(c"NSString") else {
            let _ = reply.send(Err("NSString class not found".to_string()));
            return;
        };
        // AVMediaTypeAudio's NSString value is "soun"; using the value avoids
        // depending on generated AVFoundation bindings for one constant.
        let media_type_audio: *mut AnyObject =
            msg_send![ns_string_class, stringWithUTF8String: c"soun".as_ptr()];
        if media_type_audio.is_null() {
            let _ = reply.send(Err("Could not create AVMediaTypeAudio".into()));
            return;
        }

        let status: isize = msg_send![
            capture_device_class,
            authorizationStatusForMediaType: media_type_audio
        ];
        let decided = |granted| MicrophonePermission {
            granted,
            asked: false,
        };
        match status {
            AV_AUTHORIZATION_STATUS_AUTHORIZED => {
                let _ = reply.send(Ok(decided(true)));
                return;
            }
            AV_AUTHORIZATION_STATUS_DENIED | AV_AUTHORIZATION_STATUS_RESTRICTED => {
                let _ = reply.send(Ok(decided(false)));
                return;
            }
            AV_AUTHORIZATION_STATUS_NOT_DETERMINED => {}
            _ => {
                let _ = reply.send(Ok(decided(false)));
                return;
            }
        }

        let completion = RcBlock::new(move |granted: Bool| {
            let _ = reply.send(Ok(MicrophonePermission {
                granted: granted.as_bool(),
                asked: true,
            }));
        });
        let _: () = msg_send![
            capture_device_class,
            requestAccessForMediaType: media_type_audio,
            completionHandler: &*completion
        ];
        std::mem::forget(completion);
    }
}

#[cfg(target_os = "ios")]
#[link(name = "Photos", kind = "framework")]
unsafe extern "C" {}

#[cfg(target_os = "ios")]
fn save_image_to_photos_ios(mime: &str, data_base64: &str) -> Result<(), String> {
    use base64::engine::general_purpose::STANDARD as B64;
    use base64::Engine;
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject};

    if !mime.to_ascii_lowercase().starts_with("image/") {
        return Err("Only images can be saved to Photos".into());
    }
    let bytes = B64
        .decode(data_base64)
        .map_err(|_| "Invalid image data".to_string())?;

    objc2::rc::autoreleasepool(|_| unsafe {
        let ns_data_class =
            AnyClass::get(c"NSData").ok_or_else(|| "NSData class not found".to_string())?;
        let ui_image_class =
            AnyClass::get(c"UIImage").ok_or_else(|| "UIImage class not found".to_string())?;
        let data: *mut AnyObject =
            msg_send![ns_data_class, dataWithBytes: bytes.as_ptr(), length: bytes.len()];
        if data.is_null() {
            return Err("Could not decode image data".into());
        }
        let image: *mut AnyObject = msg_send![ui_image_class, imageWithData: data];
        if image.is_null() {
            return Err("Could not create image".into());
        }
        add_to_photos_ios(move |request_class| {
            let _: *mut AnyObject =
                msg_send![request_class, creationRequestForAssetFromImage: image];
        })
    })
}

#[cfg(target_os = "ios")]
fn save_image_file_to_photos_ios(path: &std::path::Path) -> Result<(), String> {
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject};
    use std::ffi::CString;

    let path = path
        .to_str()
        .ok_or_else(|| "Stored image path is unavailable".to_string())?;
    let path = CString::new(path).map_err(|_| "Stored image path is invalid".to_string())?;
    objc2::rc::autoreleasepool(|_| unsafe {
        let string_class =
            AnyClass::get(c"NSString").ok_or_else(|| "NSString class not found".to_string())?;
        let url_class =
            AnyClass::get(c"NSURL").ok_or_else(|| "NSURL class not found".to_string())?;
        let string: *mut AnyObject = msg_send![
            string_class,
            stringWithUTF8String: path.as_ptr()
        ];
        let url: *mut AnyObject = msg_send![url_class, fileURLWithPath: string];
        if string.is_null() || url.is_null() {
            return Err("Photo library unavailable".into());
        }
        add_to_photos_ios(move |request_class| {
            let _: *mut AnyObject = msg_send![
                request_class,
                creationRequestForAssetFromImageAtFileURL: url
            ];
        })
    })
}

/// Adds one asset with add-only access (asked first, so Photos never asks for the whole
/// library). Blocks: never on the main thread, and inside an autorelease pool.
#[cfg(target_os = "ios")]
fn add_to_photos_ios(request: impl Fn(&objc2::runtime::AnyClass) + 'static) -> Result<(), String> {
    use block2::RcBlock;
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject};
    use std::ptr;

    const ADD_ONLY: isize = 1;
    const NOT_DETERMINED: isize = 0;
    const AUTHORIZED: isize = 3;
    const LIMITED: isize = 4;

    let library_class = AnyClass::get(c"PHPhotoLibrary")
        .ok_or_else(|| "PHPhotoLibrary class not found".to_string())?;
    let request_class = AnyClass::get(c"PHAssetChangeRequest")
        .ok_or_else(|| "PHAssetChangeRequest class not found".to_string())?;

    let mut status: isize =
        unsafe { msg_send![library_class, authorizationStatusForAccessLevel: ADD_ONLY] };
    if status == NOT_DETERMINED {
        let (tx, rx) = std::sync::mpsc::channel();
        let handler = RcBlock::new(move |granted: isize| {
            let _ = tx.send(granted);
        });
        let _: () = unsafe {
            msg_send![
                library_class,
                requestAuthorizationForAccessLevel: ADD_ONLY,
                handler: &*handler
            ]
        };
        status = rx
            .recv_timeout(std::time::Duration::from_secs(300))
            .unwrap_or(NOT_DETERMINED);
    }
    if status != AUTHORIZED && status != LIMITED {
        return Err("Turn on Photos for Ratspeak in Settings to save images.".into());
    }

    let library: *mut AnyObject = unsafe { msg_send![library_class, sharedPhotoLibrary] };
    if library.is_null() {
        return Err("Photo library unavailable".into());
    }
    let changes = RcBlock::new(move || request(request_class));
    let mut error: *mut AnyObject = ptr::null_mut();
    let ok: bool = unsafe {
        msg_send![
            library,
            performChangesAndWait: &*changes,
            error: &mut error
        ]
    };
    if ok {
        Ok(())
    } else {
        Err("Photo library denied or failed the save".into())
    }
}

// The shared ratspeak-diagnostics policy, as Ratspeak Core's processes: on
// desktop stderr and the file log are opt-in; Android logs to logcat
// (`Ratspeak-messenger`) and iOS to unified logging (subsystem `org.ratspeak`,
// category `messenger`), both allow-listed at info, so one capture holds both apps.
fn init_tracing() -> ratspeak_diagnostics::TracingGuard {
    ratspeak_diagnostics::init("messenger")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    if std::env::args().any(|arg| arg == "--webview-diag") {
        print_webview_diagnostics();
        std::process::exit(0);
    }
    // launchd's login job only hands the launch to LaunchServices, so that
    // turning Start at login off never ends a running app.
    #[cfg(target_os = "macos")]
    if ratspeak_shell::autostart::relaunch_from_login() {
        return;
    }
    let background = ratspeak_shell::autostart::to_tray(std::env::args());

    let linux_webkit_dmabuf_workaround = apply_linux_webkit_rendering_workarounds();

    let builder = tauri::Builder::default()
        .manage(channel_deep_link::NativeChannelShareInbox::default())
        .manage(paper_deep_link::NativePaperLinkInbox::default());
    #[cfg(target_os = "ios")]
    let builder = builder.manage(ios_alerts::NativeAlertLinkInbox::default());

    // Tauri requires single-instance to be the first plugin when it forwards
    // secondary-process deep-link arguments into the primary process.
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
        // A login launch that finds Ratspeak running changes nothing.
        if !ratspeak_shell::autostart::to_tray(&argv) {
            show_main_window(app);
        }
    }));

    let builder = builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_notification::init());

    // WebKitGTK denies camera requests the app does not answer; grant only our
    // own page so the contact QR scanner works.
    #[cfg(target_os = "linux")]
    let builder = builder.on_permission_request(|webview, kind| {
        let own_page = webview
            .url()
            .is_ok_and(|url| url.scheme() == "tauri" && url.host_str() == Some("localhost"));
        match kind {
            tauri::webview::PermissionKind::Camera if own_page => {
                tauri::webview::PermissionResponse::Allow
            }
            _ => tauri::webview::PermissionResponse::Default,
        }
    });

    // Mobile haptics bridge — navigator.vibrate is a no-op in WKWebView so
    // iOS needs UIImpactFeedbackGenerator via this plugin.
    #[cfg(any(target_os = "ios", target_os = "android"))]
    let builder = {
        let b = builder.plugin(tauri_plugin_haptics::init());
        tracing::info!("[haptics] tauri-plugin-haptics registered");
        b
    };

    let context = tauri::generate_context!();
    #[cfg(target_os = "android")]
    let context = {
        let mut context = context;
        channel_deep_link::configure_android_runtime(context.config_mut());
        context
    };

    // Everything else the WebView calls is forwarded by `host_call`; the
    // host's registry decides what may run.
    let app = builder
        .invoke_handler(tauri::generate_handler![
            ratspeak_shell::agreement::agreement_state,
            accept_agreement,
            ratspeak_shell::commands::app_info,
            ratspeak_shell::commands::host_call,
            ratspeak_shell::commands::host_state,
            ratspeak_shell::commands::host_reconnect,
            core_off::host_continue_offline,
            core_off::core_turn_on,
            ratspeak_shell::old_app::quit_old_app,
            ratspeak_shell::native_theme::set_native_theme,
            ratspeak_shell::biometry::biometry,
            ratspeak_shell::biometry::biometry_enroll,
            ratspeak_shell::biometry::biometry_sign,
            ratspeak_shell::biometry::biometry_forget,
            ratspeak_shell::biometry::cover_in_switcher,
            set_window_decorations,
            open_external_url,
            open_support_email,
            set_unread_badge,
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            network_app::open_network_app,
            #[cfg(target_os = "android")]
            android_native::open_network_app,
            #[cfg(target_os = "ios")]
            ios_client::ios_use_on_its_own,
            #[cfg(target_os = "ios")]
            ios_client::ios_profile_summary,
            #[cfg(target_os = "ios")]
            ios_client::ios_standalone_retry,
            #[cfg(target_os = "ios")]
            ios_client::host_recover,
            #[cfg(target_os = "ios")]
            ios_client::host_unlock,
            #[cfg(target_os = "ios")]
            ios_client::host_start_over,
            #[cfg(target_os = "ios")]
            ios_client::open_network_app,
            #[cfg(target_os = "ios")]
            ios_client::ios_client_state,
            #[cfg(target_os = "ios")]
            ios_client::ios_choose_standalone,
            #[cfg(target_os = "ios")]
            ios_client::ios_move_start,
            #[cfg(target_os = "android")]
            android_client::android_client_state,
            #[cfg(target_os = "android")]
            android_client::android_choose_standalone,
            #[cfg(target_os = "android")]
            android_client::android_standalone_retry,
            #[cfg(target_os = "android")]
            android_client::host_recover,
            #[cfg(target_os = "android")]
            android_client::host_unlock,
            #[cfg(target_os = "android")]
            android_client::host_start_over,
            #[cfg(target_os = "android")]
            android_client::android_core_retry,
            #[cfg(target_os = "ios")]
            ios_alerts::peek_native_alert_link,
            #[cfg(target_os = "ios")]
            ios_alerts::ack_native_alert_link,
            #[cfg(target_os = "ios")]
            ios_calls::ios_call_ring_state,
            #[cfg(target_os = "ios")]
            ios_calls::ios_call_launch,
            #[cfg(target_os = "ios")]
            ios_calls::ios_call_answer,
            #[cfg(target_os = "ios")]
            ios_calls::ios_call_end,
            login_item::login_item_state,
            login_item::set_login_item,
            #[cfg(not(target_os = "ios"))]
            shut_down::shut_down_app,
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            shut_down::quit_app,
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            ratspeak_shell::tray::tray_icon_state,
            #[cfg(all(
                not(any(target_os = "android", target_os = "ios")),
                not(target_os = "macos")
            ))]
            set_tray_icon,
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            close_button::close_button_action,
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            close_button::set_close_button_action,
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            network_autostart::network_autostart_state,
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            network_autostart::set_network_autostart,
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            network_autostart::network_autostart_retry,
            login_item::open_login_items,
            open_mobile_app_settings,
            save_image_to_photos,
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            stored_attachment::save_stored_attachment_native,
            #[cfg(any(target_os = "android", target_os = "ios"))]
            save_stored_attachment_native,
            request_microphone_permission,
            #[cfg(target_os = "linux")]
            clipboard_image::read_clipboard_image,
            channel_deep_link::peek_native_channel_share,
            channel_deep_link::ack_native_channel_share,
            paper_deep_link::peek_native_paper_link,
            paper_deep_link::ack_native_paper_link,
            channel_links::api_channel_share,
            channel_links::api_preview_channel_share,
            #[cfg(any(target_os = "android", target_os = "ios"))]
            text_share::list_text_shares,
            #[cfg(any(target_os = "android", target_os = "ios"))]
            text_share::edit_text_share,
            #[cfg(target_os = "ios")]
            text_share::read_shared_file,
            #[cfg(target_os = "android")]
            android_audio::device::voice_ringtone_play,
            #[cfg(target_os = "android")]
            android_audio::device::voice_ringtone_stop,
            #[cfg(target_os = "android")]
            android_audio::device::voice_call_audio_route,
            #[cfg(target_os = "android")]
            android_audio::device::voice_call_audio_outputs,
            link_hold::hold_host_link,
            link_hold::release_host_link,
            #[cfg(target_os = "ios")]
            local_image::inspect_image_locally,
            #[cfg(target_os = "ios")]
            local_image::prepare_image_locally,
            #[cfg(target_os = "ios")]
            local_image::discard_image_locally,
            #[cfg(target_os = "ios")]
            ios_calls::voice_ringtone_play,
            #[cfg(target_os = "ios")]
            ios_calls::voice_ringtone_stop,
            #[cfg(target_os = "ios")]
            ios_calls::voice_call_audio_route,
            #[cfg(target_os = "ios")]
            ios_calls::voice_call_audio_outputs,
        ])
        .setup(move |app| {
            #[cfg(target_os = "windows")]
            set_app_user_model_id(&app.config().identifier);
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            ratspeak_shell::install(
                app.handle(),
                ClientKind::Messenger,
                &ratspeak_shell::data_root(app.handle()),
                display_version(),
            );
            // Ratspeak Core's client, or Ratspeak's own host without it.
            #[cfg(target_os = "android")]
            android_client::install(app.handle(), display_version());
            #[cfg(target_os = "ios")]
            ios_client::install(app.handle(), display_version());
            hide_callers::install(app.handle());
            app.manage(link_hold::LinkHolds::default());
            #[cfg(target_os = "ios")]
            {
                app.manage(local_image::LocalImages::default());
                ios_audio::device::install(app.handle());
                ios_alerts::install(app.handle());
                ios_calls::install(app.handle());
            }
            #[cfg(target_os = "android")]
            {
                android_lifecycle::window_created();
                android_audio::device::install(app.handle());
                android_calls::install(app.handle());
            }
            // Android's alerts come from `:alerts`, which Ratspeak Core binds;
            // iOS's from Ratspeak Core, which posts them for this app.
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            alerts::install(app.handle());
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            {
                network_autostart::install(app.handle());
                core_off::desktop::install(app.handle());
                install_welcome_return(app.handle());
            }
            #[cfg(target_os = "macos")]
            ratspeak_shell::autostart::disable_relaunch_on_login();
            tauri::async_runtime::spawn(login_item::refresh());
            // A login launch finds Start at login decided already; before the
            // agreement, accepting it applies the default.
            let agreed = !ratspeak_shell::agreement::stored(&ratspeak_shell::preferences::read(
                app.handle(),
            ))
            .is_null();
            if !background && agreed {
                apply_login_default(app.handle());
            }

            // Programmatic window construction so we can attach on_download.
            let window = main_window_builder(app.handle());

            // Window prefs live in the host and must be read before the build.
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            let settings = host_app_settings(app.handle());

            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            let window = window
                .title(PRODUCT_NAME)
                .inner_size(1200.0, 800.0)
                .min_inner_size(
                    ratspeak_shell::window_fit::MIN_INNER_SIZE.0,
                    ratspeak_shell::window_fit::MIN_INNER_SIZE.1,
                )
                .disable_drag_drop_handler()
                .devtools(
                    ratspeak_diagnostics::diagnostics_enabled()
                        || settings["developer_mode"].as_bool().unwrap_or(false),
                );

            #[cfg(target_os = "linux")]
            let window = {
                use ratspeak_shell::window_prefs::{self, DecorationsPref};
                let pref = DecorationsPref::from_setting(settings["window_decorations"].as_str());
                let decorations = window_prefs::resolve_window_decorations(
                    pref,
                    window_prefs::detect_session_env(),
                );
                if !decorations {
                    tracing::info!(
                        pref = pref.as_setting(),
                        "hiding window decorations (tiling Wayland compositor)"
                    );
                }
                window.decorations(decorations)
            };

            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            let window = window.on_download(|webview, event| {
                // The page learns how its download ended, not that it began.
                let report = |url: &tauri::Url, status: &str| {
                    let _ = tauri::Emitter::emit(
                        &webview,
                        "download_result",
                        serde_json::json!({ "url": url.as_str(), "status": status }),
                    );
                };
                match event {
                    DownloadEvent::Requested { url, destination } => {
                        let name = ratspeak_shell::download::dialog_name(&url, destination);
                        match rfd::FileDialog::new().set_file_name(name).save_file() {
                            Some(path) => {
                                *destination = path;
                                true
                            }
                            None => {
                                report(&url, "cancelled");
                                false
                            }
                        }
                    }
                    DownloadEvent::Finished { url, success, .. } => {
                        if !success {
                            tracing::debug!(reason = "download_failed", "download failed");
                        }
                        report(&url, if success { "saved" } else { "failed" });
                        true
                    }
                    _ => true,
                }
            });

            // A login launch keeps the window closed, as a reopen would find it.
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            let window = window.visible(!background);
            let _window = window.build()?;
            // The link starts unseen; a normal launch says its window is on screen.
            ratspeak_shell::set_visible(app.handle(), !background);
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            {
                // A hidden login window must not be brought up by a maximize.
                if !background {
                    ratspeak_shell::window_fit::maximize_if_larger_than_screen(&_window);
                }
                ratspeak_shell::window_fit::fit_desktop_layout(app.handle());
            }
            channel_deep_link::install(app);
            #[cfg(any(target_os = "android", target_os = "ios"))]
            text_share::install(app.handle());

            #[cfg(all(
                not(any(target_os = "android", target_os = "ios")),
                not(target_os = "macos")
            ))]
            ratspeak_shell::tray::install_if_wanted(
                app.handle(),
                PRODUCT_NAME,
                install_desktop_tray,
            );

            // iOS edge-to-edge: env(safe-area-inset-*) + viewport-fit=cover
            // drive the layout; disable WKWebView's automatic inset adjustment.
            #[cfg(target_os = "ios")]
            {
                // Swizzle WKContentView.inputAccessoryView → nil so the keyboard
                // sits flush under the compose bar (no prev/next/done toolbar).
                unsafe {
                    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};

                    let class_name = c"WKContentView";
                    if let Some(cls) = AnyClass::get(class_name) {
                        let sel = objc2::sel!(inputAccessoryView);

                        unsafe extern "C-unwind" fn nil_input_accessory(
                            _this: *mut AnyObject,
                            _cmd: Sel,
                        ) -> *const AnyObject {
                            std::ptr::null()
                        }

                        let imp: Imp = std::mem::transmute(
                            nil_input_accessory
                                as unsafe extern "C-unwind" fn(
                                    *mut AnyObject,
                                    Sel,
                                )
                                    -> *const AnyObject,
                        );
                        // ObjC type encoding: returns @, takes self (@), selector (:).
                        let types = c"@@:".as_ptr();
                        objc2::ffi::class_replaceMethod(
                            cls as *const AnyClass as *mut AnyClass,
                            sel,
                            imp,
                            types,
                        );
                    }
                }

                let _ = _window.with_webview(|webview| unsafe {
                    use objc2::rc::Retained;
                    use objc2::runtime::AnyObject;
                    use objc2_ui_kit::UIScrollView;
                    use objc2_ui_kit::UIScrollViewContentInsetAdjustmentBehavior;

                    let wk_webview_ptr = webview.inner() as *mut AnyObject;
                    let wk_webview: &AnyObject = &*(wk_webview_ptr as *const AnyObject);
                    let scroll_view: Retained<UIScrollView> =
                        objc2::msg_send![wk_webview, scrollView];
                    scroll_view.setContentInsetAdjustmentBehavior(
                        UIScrollViewContentInsetAdjustmentBehavior::Never,
                    );
                    // A long-press preview would fetch a peer's link without the leaving-app warning.
                    let _: () = objc2::msg_send![wk_webview, setAllowsLinkPreview: false];
                });

                unsafe { register_ios_memory_warning_observer(app.handle()) };
            }

            Ok(())
        })
        .build(context)
        .expect("error while building Ratspeak");

    // Initialize file diagnostics only after Builder::build has completed.
    // The desktop single-instance plugin may exit a secondary process during
    // build; that process must never touch or rotate the primary's logs.
    let mut tracing_guard = init_tracing();
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    diagnostic_log::follow(app.handle());
    if linux_webkit_dmabuf_workaround {
        tracing::info!("WebKitGTK < 2.46: disabled DMA-BUF renderer for Wayland startup");
    }

    // Quitting closes only this window's process; Ratspeak Core keeps running.
    app.run(|app_handle, event| {
        #[cfg(target_os = "android")]
        android_lifecycle::on_run_event(app_handle, &event);

        #[cfg(any(target_os = "ios", target_os = "android"))]
        let _ = app_handle;

        // iOS: the shell follows the app's own lifecycle (`ratspeak_shell::lifecycle`).
        #[cfg(target_os = "ios")]
        let _ = event;

        #[cfg(not(any(target_os = "ios", target_os = "android")))]
        match event {
            tauri::RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::CloseRequested { api, .. },
                ..
            } if label == "main" && ratspeak_shell::tray::close_hides_window(app_handle) => {
                api.prevent_close();
                close_main_window(app_handle);
            }
            tauri::RunEvent::WindowEvent {
                label,
                event:
                    tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. },
                ..
            } if label == "main" => ratspeak_shell::window_fit::fit_desktop_layout(app_handle),
            tauri::RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::Focused(true),
                ..
            } if label == "main" => alerts::focused(app_handle),
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen {
                has_visible_windows,
                ..
            } if !has_visible_windows => {
                show_main_window(app_handle);
            }
            _ => {}
        }
    });
    tracing_guard.shutdown();
}

#[cfg(all(
    not(any(target_os = "android", target_os = "ios")),
    not(target_os = "macos")
))]
fn install_desktop_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let show = MenuItem::with_id(
        app,
        TRAY_SHOW_ID,
        format!("Show {PRODUCT_NAME}"),
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(
        app,
        TRAY_QUIT_ID,
        format!("Quit {PRODUCT_NAME}"),
        true,
        None::<&str>,
    )?;
    let menu = Menu::with_items(app, &[&show, &quit])?;

    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip(PRODUCT_NAME)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            if event.id() == TRAY_SHOW_ID {
                show_main_window(app);
            } else if event.id() == TRAY_QUIT_ID {
                app.exit(0);
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        tray = tray.icon(icon);
    }
    tray.build(app)?;
    Ok(())
}

/// Linux's Tray icon switch, applied at once: off removes the icon, so closing
/// the window quits; on brings it back where a tray exists.
#[cfg(all(
    not(any(target_os = "android", target_os = "ios")),
    not(target_os = "macos")
))]
#[tauri::command]
async fn set_tray_icon(
    app: tauri::AppHandle,
    shown: bool,
) -> Result<serde_json::Value, ShellError> {
    ratspeak_shell::tray::set_shown(&app, TRAY_ID, shown, install_desktop_tray)
}

/// A fresh private folder for one export, named as the file will be saved;
/// exports older than a day are removed first.
#[cfg(target_os = "ios")]
fn prepare_file_export_ios(filename: &str) -> Result<std::path::PathBuf, String> {
    use std::os::unix::fs::PermissionsExt;

    let root = std::env::temp_dir().join("ratspeak-native-exports");
    std::fs::create_dir_all(&root)
        .map_err(|_| "Could not prepare the file exporter".to_string())?;
    std::fs::set_permissions(&root, std::fs::Permissions::from_mode(0o700))
        .map_err(|_| "Could not secure the file exporter".to_string())?;

    if let Ok(entries) = std::fs::read_dir(&root) {
        let cutoff =
            std::time::SystemTime::now().checked_sub(std::time::Duration::from_secs(24 * 60 * 60));
        for entry in entries.flatten() {
            let stale = cutoff.is_some_and(|cutoff| {
                entry
                    .metadata()
                    .and_then(|metadata| metadata.modified())
                    .is_ok_and(|modified| modified < cutoff)
            });
            if stale {
                let _ = std::fs::remove_dir_all(entry.path());
            }
        }
    }

    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let export_dir = root.join(format!("{}-{nonce}", std::process::id()));
    std::fs::create_dir(&export_dir)
        .map_err(|_| "Could not prepare the file exporter".to_string())?;
    std::fs::set_permissions(&export_dir, std::fs::Permissions::from_mode(0o700))
        .map_err(|_| "Could not secure the file exporter".to_string())?;
    // The sender names the file; only its last component names it here.
    let name = std::path::Path::new(filename)
        .file_name()
        .filter(|name| !name.is_empty())
        .unwrap_or(std::ffi::OsStr::new("download"));
    Ok(export_dir.join(name))
}

/// The key window of a connected window scene (else its first window);
/// `UIApplication.windows` is deprecated under the scene lifecycle.
#[cfg(target_os = "ios")]
unsafe fn scene_key_window(
    application: *mut objc2::runtime::AnyObject,
) -> *mut objc2::runtime::AnyObject {
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject, Bool};

    let Some(window_scene_class) = AnyClass::get(c"UIWindowScene") else {
        return std::ptr::null_mut();
    };
    let mut fallback: *mut AnyObject = std::ptr::null_mut();
    unsafe {
        let scenes: *mut AnyObject = msg_send![application, connectedScenes];
        let scenes: *mut AnyObject = msg_send![scenes, allObjects];
        let scene_count: usize = msg_send![scenes, count];
        for index in 0..scene_count {
            let scene: *mut AnyObject = msg_send![scenes, objectAtIndex: index];
            let is_window_scene: Bool = msg_send![scene, isKindOfClass: window_scene_class];
            if !is_window_scene.as_bool() {
                continue;
            }
            let windows: *mut AnyObject = msg_send![scene, windows];
            let window_count: usize = msg_send![windows, count];
            for window_index in 0..window_count {
                let window: *mut AnyObject = msg_send![windows, objectAtIndex: window_index];
                let is_key: Bool = msg_send![window, isKeyWindow];
                if is_key.as_bool() {
                    return window;
                }
                if fallback.is_null() {
                    fallback = window;
                }
            }
        }
    }
    fallback
}

#[cfg(target_os = "ios")]
fn present_file_export_ios(path: &std::path::Path) -> Result<(), String> {
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject};
    use std::ffi::CString;
    use std::ptr;

    let path = path
        .to_str()
        .ok_or_else(|| "Stored file path is unavailable".to_string())?;
    let path = CString::new(path).map_err(|_| "Stored file path is invalid".to_string())?;
    unsafe {
        let string_class =
            AnyClass::get(c"NSString").ok_or_else(|| "NSString class not found".to_string())?;
        let url_class =
            AnyClass::get(c"NSURL").ok_or_else(|| "NSURL class not found".to_string())?;
        let array_class =
            AnyClass::get(c"NSArray").ok_or_else(|| "NSArray class not found".to_string())?;
        let picker_class = AnyClass::get(c"UIDocumentPickerViewController")
            .ok_or_else(|| "File exporter is unavailable".to_string())?;
        let application_class = AnyClass::get(c"UIApplication")
            .ok_or_else(|| "UIApplication class not found".to_string())?;

        let string: *mut AnyObject = msg_send![string_class, stringWithUTF8String: path.as_ptr()];
        let url: *mut AnyObject = msg_send![url_class, fileURLWithPath: string];
        let urls: *mut AnyObject = msg_send![array_class, arrayWithObject: url];
        let allocated: *mut AnyObject = msg_send![picker_class, alloc];
        let picker: *mut AnyObject = msg_send![allocated, initForExportingURLs: urls, asCopy: true];
        // `init` returns it retained; presenting retains it again, so this one is ours to release.
        let Some(picker) = objc2::rc::Retained::from_raw(picker) else {
            return Err("File exporter is unavailable".to_string());
        };
        let application: *mut AnyObject = msg_send![application_class, sharedApplication];
        let window = scene_key_window(application);
        let mut controller: *mut AnyObject = if window.is_null() {
            ptr::null_mut()
        } else {
            msg_send![window, rootViewController]
        };
        if string.is_null() || url.is_null() || urls.is_null() || controller.is_null() {
            return Err("File exporter is unavailable".to_string());
        }
        for _ in 0..8 {
            let presented: *mut AnyObject = msg_send![controller, presentedViewController];
            if presented.is_null() {
                break;
            }
            controller = presented;
        }
        let completion: *mut AnyObject = ptr::null_mut();
        let _: () = msg_send![
            controller,
            presentViewController: &*picker,
            animated: true,
            completion: completion
        ];
    }
    Ok(())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn hide_main_window(app: &tauri::AppHandle) {
    ratspeak_shell::set_visible(app, false);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios", target_os = "windows")))]
fn close_main_window(app: &tauri::AppHandle) {
    hide_main_window(app);
}

/// Windows follows the stored close-button choice and asks when there is none.
#[cfg(target_os = "windows")]
fn close_main_window(app: &tauri::AppHandle) {
    use close_button::CloseButtonAction;
    use std::sync::atomic::{AtomicBool, Ordering};

    static PROMPT_OPEN: AtomicBool = AtomicBool::new(false);
    if PROMPT_OPEN.swap(true, Ordering::AcqRel) {
        return;
    }
    let parent = app
        .get_webview_window("main")
        .and_then(|window| window.hwnd().ok())
        .map_or(0, |hwnd| hwnd.0 as isize);
    let handle = app.clone();
    // The preference read and the modal prompt both block; keep them off the event loop.
    let spawned = std::thread::Builder::new()
        .name("close-prompt".into())
        .spawn(move || {
            let action = match close_button::stored(&handle) {
                CloseButtonAction::Ask => match close_prompt::ask(parent) {
                    (close_prompt::Choice::Cancel, _) => None,
                    (choice, remember) => {
                        let action = if choice == close_prompt::Choice::Quit {
                            CloseButtonAction::Quit
                        } else {
                            CloseButtonAction::Tray
                        };
                        if remember && close_button::remember(&handle, action).is_err() {
                            tracing::warn!(
                                reason = "close_choice_not_saved",
                                "close button choice not saved"
                            );
                        }
                        Some(action)
                    }
                },
                stored => Some(stored),
            };
            PROMPT_OPEN.store(false, Ordering::Release);
            match action {
                Some(CloseButtonAction::Quit) => handle.exit(0),
                Some(CloseButtonAction::Tray | CloseButtonAction::Ask) => hide_main_window(&handle),
                None => {}
            }
        });
    if spawned.is_err() {
        PROMPT_OPEN.store(false, Ordering::Release);
        hide_main_window(app);
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub(crate) fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    ratspeak_shell::set_visible(app, true);
}

/// Ratspeak Core hands the welcome back here (the connect step ends, or a
/// restore is abandoned); this window comes forward and the page takes the route.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn install_welcome_return(app: &tauri::AppHandle) {
    ratspeak_shell::observe(app, |app, event| {
        if event.name == "app_route"
            && matches!(
                event.payload.get("route").and_then(|r| r.as_str()),
                Some("tour" | "welcome")
            )
        {
            show_main_window(app);
        }
    });
}

/// This window's own memory warnings reach its page, as Android's activity
/// hands them over; the host reports its own.
#[cfg(target_os = "ios")]
unsafe fn register_ios_memory_warning_observer(app: &tauri::AppHandle) {
    use block2::RcBlock;
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject};

    let Some(center_class) = AnyClass::get(c"NSNotificationCenter") else {
        tracing::debug!(
            reason = "notification_center_unavailable",
            "iOS memory observer unavailable"
        );
        return;
    };
    let Some(string_class) = AnyClass::get(c"NSString") else {
        tracing::debug!(
            reason = "nsstring_unavailable",
            "iOS memory observer unavailable"
        );
        return;
    };
    let center: *mut AnyObject = msg_send![center_class, defaultCenter];
    let name: *mut AnyObject = msg_send![
        string_class,
        stringWithUTF8String: c"UIApplicationDidReceiveMemoryWarningNotification".as_ptr()
    ];
    if center.is_null() || name.is_null() {
        return;
    }
    let app = app.clone();
    let block = RcBlock::new(move |_notification: *mut AnyObject| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.eval(
                "window._rsAttachmentMemoryPressure && window._rsAttachmentMemoryPressure(true)",
            );
        }
        ios_client::memory_warning();
    });
    let observer: *mut AnyObject = msg_send![
        center,
        addObserverForName: name,
        object: std::ptr::null_mut::<AnyObject>(),
        queue: std::ptr::null_mut::<AnyObject>(),
        usingBlock: &*block
    ];
    if observer.is_null() {
        tracing::debug!(
            reason = "observer_registration_failed",
            "iOS memory observer unavailable"
        );
    }
}
