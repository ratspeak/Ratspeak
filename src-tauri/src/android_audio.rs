//! Android: this window is the host's audio device (`audio_device`);
//! Kotlin's `RatspeakAudioDevice` records and plays the streams the host
//! opens. Call tones and the call's route belong to the process holding the
//! call's audio, so this window answers `voice_ringtone_*` and
//! `voice_call_audio_route` itself.

use ratspeak_ipc_client::api::voice::AudioPurpose;

/// `RatspeakAudioDevice`'s purposes.
fn purpose_name(purpose: AudioPurpose) -> &'static str {
    match purpose {
        AudioPurpose::Call => "call",
        AudioPurpose::MemoRecord => "memo_record",
        AudioPurpose::MemoPlay => "memo_play",
    }
}

#[cfg(target_os = "android")]
pub(crate) mod device {
    use std::sync::OnceLock;

    use jni::objects::{GlobalRef, JClass, JObject, JString, JValue};
    use jni::sys::{jboolean, jbyteArray, jint, jlong};
    use jni::JNIEnv;
    use ratspeak_shell::ShellError;
    use serde::Serialize;
    use tauri::AppHandle;

    use super::*;
    use crate::audio_device::device::{self as audio, Backend};
    use crate::audio_device::{
        route_call, AudioOutputs, PlatformCounts, Report, RingtoneMode, RouteArgs,
    };

    const DEVICE: &str = "org/ratspeak/android/RatspeakAudioDevice";
    const RINGTONE: &str = "org/ratspeak/android/RatspeakRingtone";

    static CLASS: OnceLock<GlobalRef> = OnceLock::new();

    #[derive(Serialize)]
    pub(crate) struct RingtoneStarted {
        started: bool,
    }

    #[derive(Serialize)]
    pub(crate) struct RingtoneStopped {
        stopped: bool,
    }

    #[derive(Serialize)]
    pub(crate) struct RouteApplied {
        applied: bool,
    }

    struct Kotlin;

    pub(crate) fn install(app: &AppHandle) {
        let Some(class) = crate::android_native::class_ref(DEVICE) else {
            tracing::warn!(
                reason = "audio_device_unavailable",
                "Android audio device missing"
            );
            return;
        };
        let _ = CLASS.set(class);
        audio::install(app, &Kotlin);
    }

    impl Backend for Kotlin {
        fn open(&self, purpose: AudioPurpose, stream_in: i32, stream_out: i32) {
            with_device(|env, class| {
                let purpose = env.new_string(purpose_name(purpose))?;
                env.call_static_method(
                    class,
                    "open",
                    "(Ljava/lang/String;II)Z",
                    &[
                        JValue::Object(purpose.into()),
                        JValue::Int(stream_in),
                        JValue::Int(stream_out),
                    ],
                )?;
                Ok(())
            });
        }

        fn close(&self, stream_in: i32, stream_out: i32) {
            with_device(|env, class| {
                env.call_static_method(
                    class,
                    "close",
                    "(II)V",
                    &[JValue::Int(stream_in), JValue::Int(stream_out)],
                )?;
                Ok(())
            });
        }

        fn detached(&self) {
            with_device(|env, class| {
                env.call_static_method(class, "detached", "()V", &[])?;
                Ok(())
            });
        }

        /// Kotlin only queues it.
        fn play(&self, stream: u32, data: &[u8]) {
            let Ok(stream) = i32::try_from(stream) else {
                return;
            };
            with_device(|env, class| {
                let pcm = JObject::from(env.byte_array_from_slice(data)?);
                let result = env.call_static_method(
                    class,
                    "play",
                    "(I[B)V",
                    &[JValue::Int(stream), JValue::Object(pcm)],
                );
                let _ = env.delete_local_ref(pcm);
                result.map(|_| ())
            });
        }
    }

    fn with_device(call: impl FnOnce(&JNIEnv, JClass) -> jni::errors::Result<()>) {
        let (Some(vm), Some(class)) = (crate::android_native::java_vm(), CLASS.get()) else {
            return;
        };
        // These threads live as long as the process; attaching once saves a JNI
        // attach per frame.
        let Ok(env) = vm.attach_current_thread_permanently() else {
            return;
        };
        if call(&env, JClass::from(class.as_obj())).is_err()
            || env.exception_check().unwrap_or(false)
        {
            let _ = env.exception_clear();
        }
    }

    #[unsafe(no_mangle)]
    extern "system" fn Java_org_ratspeak_android_RatspeakAudioDevice_nativeCaptured(
        env: JNIEnv,
        _class: JClass,
        stream: jint,
        pcm: jbyteArray,
        length: jint,
    ) {
        let Ok(stream) = u32::try_from(stream) else {
            return;
        };
        let Ok(mut data) = env.convert_byte_array(pcm) else {
            let _ = env.exception_clear();
            return;
        };
        data.truncate(usize::try_from(length).unwrap_or(0));
        audio::captured(stream, &data);
    }

    #[unsafe(no_mangle)]
    extern "system" fn Java_org_ratspeak_android_RatspeakAudioDevice_nativePlayed(
        _env: JNIEnv,
        _class: JClass,
        stream: jint,
        frames: jlong,
    ) {
        let (Ok(stream), Ok(frames)) = (u32::try_from(stream), u64::try_from(frames)) else {
            return;
        };
        audio::report(Report::Played { stream, frames });
    }

    #[unsafe(no_mangle)]
    extern "system" fn Java_org_ratspeak_android_RatspeakAudioDevice_nativeInterrupted(
        _env: JNIEnv,
        _class: JClass,
        stream: jint,
    ) {
        let Ok(stream) = u32::try_from(stream) else {
            return;
        };
        audio::report(Report::Interrupted { stream });
    }

    /// A call's counts on its playback and recording threads.
    #[unsafe(no_mangle)]
    #[allow(clippy::too_many_arguments)]
    extern "system" fn Java_org_ratspeak_android_RatspeakAudioDevice_nativeStats(
        _env: JNIEnv,
        _class: JClass,
        stream_in: jint,
        stream_out: jint,
        played: jlong,
        underruns: jlong,
        dropped: jlong,
        restarts: jlong,
        closed: jboolean,
    ) {
        let count = |value: jlong| u64::try_from(value).unwrap_or(0);
        audio::call_counts(PlatformCounts {
            stream_in,
            stream_out,
            played: count(played),
            underruns: count(underruns),
            dropped: count(dropped),
            restarts: count(restarts),
            closed: closed != 0,
            output: None,
        });
    }

    /// `RatspeakRingtone` runs on the main thread and waits for it.
    async fn ringtone(
        call: impl FnOnce(&JNIEnv, JClass) -> jni::errors::Result<bool> + Send + 'static,
    ) -> bool {
        tauri::async_runtime::spawn_blocking(move || {
            crate::android_native::with_android_class(RINGTONE, call).unwrap_or(false)
        })
        .await
        .unwrap_or(false)
    }

    #[tauri::command]
    pub(crate) async fn voice_ringtone_play(
        mode: RingtoneMode,
    ) -> Result<RingtoneStarted, ShellError> {
        let mode = mode.name();
        let started = ringtone(move |env, class| {
            let mode = env.new_string(mode)?;
            env.call_static_method(
                class,
                "play",
                "(Ljava/lang/String;)Z",
                &[JValue::Object(mode.into())],
            )?
            .z()
        })
        .await;
        Ok(RingtoneStarted { started })
    }

    #[tauri::command]
    pub(crate) async fn voice_ringtone_stop() -> Result<RingtoneStopped, ShellError> {
        let stopped = ringtone(|env, class| {
            env.call_static_method(class, "stop", "()V", &[])?;
            Ok(true)
        })
        .await;
        Ok(RingtoneStopped { stopped })
    }

    #[tauri::command]
    pub(crate) async fn voice_call_audio_route(
        args: RouteArgs,
    ) -> Result<RouteApplied, ShellError> {
        let Some((action, role, token)) = route_call(args) else {
            return Err(ShellError::new(
                "bad_request",
                "Call audio route is invalid",
            ));
        };
        let applied = ringtone(move |env, class| {
            let action = env.new_string(action)?;
            let role = env.new_string(role)?;
            let token = env.new_string(token)?;
            env.call_static_method(
                class,
                "route",
                "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Z",
                &[
                    JValue::Object(action.into()),
                    JValue::Object(role.into()),
                    JValue::Object(token.into()),
                ],
            )?
            .z()
        })
        .await;
        Ok(RouteApplied { applied })
    }

    /// The call's outputs for the page's Audio sheet (communication devices, Android 12 and later).
    #[tauri::command]
    pub(crate) async fn voice_call_audio_outputs() -> Result<AudioOutputs, ShellError> {
        let json = tauri::async_runtime::spawn_blocking(|| {
            crate::android_native::with_android_class(RINGTONE, |env, class| {
                let outputs = env
                    .call_static_method(class, "outputs", "()Ljava/lang/String;", &[])?
                    .l()?;
                let outputs: String = env.get_string(JString::from(outputs))?.into();
                Ok(outputs)
            })
            .unwrap_or_default()
        })
        .await
        .unwrap_or_default();
        Ok(AudioOutputs::parse(&json))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn purposes_have_the_names_kotlin_opens() {
        let kotlin = include_str!(
            "../gen/android/app/src/main/java/org/ratspeak/android/RatspeakAudioDevice.kt"
        );
        for (purpose, name) in [
            (AudioPurpose::Call, "CALL = \"call\""),
            (AudioPurpose::MemoRecord, "MEMO_RECORD = \"memo_record\""),
            (AudioPurpose::MemoPlay, "MEMO_PLAY = \"memo_play\""),
        ] {
            assert!(name.ends_with(&format!("\"{}\"", purpose_name(purpose))));
            assert!(kotlin.contains(name), "{name}");
        }
    }
}
