//! iOS: this window is the host's audio device (`audio_device`), as on
//! Android: the host runs in Ratspeak Core's packet tunnel with no audio
//! of its own. Swift's `RatspeakAudioDevice` (reached by name through the
//! Objective-C runtime) records and plays the streams it opens, and reports
//! back through the `ratspeak_audio_*` functions here, which
//! `gen/apple/Sources/ratspeak/bindings/ratspeak_audio.h` declares for it.

use ratspeak_ipc_client::api::voice::AudioPurpose;

/// `RatspeakAudioDevice`'s purposes.
fn purpose_code(purpose: AudioPurpose) -> isize {
    match purpose {
        AudioPurpose::Call => 0,
        AudioPurpose::MemoRecord => 1,
        AudioPurpose::MemoPlay => 2,
    }
}

#[cfg(target_os = "ios")]
pub(crate) mod device {
    use std::ffi::{c_char, c_void, CStr};
    use std::sync::OnceLock;

    use objc2::msg_send;
    use objc2::rc::autoreleasepool;
    use objc2::runtime::AnyClass;
    use tauri::{AppHandle, Emitter};

    use super::*;
    use crate::audio_device::device::{self as audio, Backend};
    use crate::audio_device::{OutputUse, PlatformCounts, Report};

    struct Swift;

    static APP: OnceLock<AppHandle> = OnceLock::new();

    /// The page hears whether the call records from the microphone.
    const MICROPHONE_EVENT: &str = "call_microphone_changed";

    #[derive(serde::Serialize, Clone)]
    struct CallMicrophone {
        available: bool,
    }

    fn class() -> Option<&'static AnyClass> {
        AnyClass::get(c"RatspeakAudioDevice")
    }

    pub(crate) fn install(app: &AppHandle) {
        if class().is_none() {
            tracing::warn!(
                reason = "audio_device_unavailable",
                "iOS audio device missing"
            );
            return;
        }
        let _ = APP.set(app.clone());
        audio::install(app, &Swift);
    }

    /// The device's own thread and the shell's live as long as the process,
    /// so each call drains what it autoreleases.
    fn with_device(call: impl FnOnce(&AnyClass)) {
        if let Some(class) = class() {
            autoreleasepool(|_| call(class));
        }
    }

    impl Backend for Swift {
        fn open(&self, purpose: AudioPurpose, stream_in: i32, stream_out: i32) {
            let purpose = purpose_code(purpose);
            with_device(|class| {
                // SAFETY: `openPurpose:streamIn:streamOut:` takes an NSInteger and two int32_t and returns BOOL.
                let _: bool = unsafe {
                    msg_send![class, openPurpose: purpose, streamIn: stream_in, streamOut: stream_out]
                };
            });
        }

        fn close(&self, stream_in: i32, stream_out: i32) {
            with_device(|class| {
                // SAFETY: `closeStreamIn:streamOut:` takes two int32_t and returns nothing.
                let _: () =
                    unsafe { msg_send![class, closeStreamIn: stream_in, streamOut: stream_out] };
            });
        }

        fn detached(&self) {
            with_device(|class| {
                // SAFETY: `detached` takes nothing and returns nothing.
                let _: () = unsafe { msg_send![class, detached] };
            });
        }

        fn play(&self, stream: u32, pcm: &[u8]) {
            let (Ok(stream), Ok(length)) = (i32::try_from(stream), isize::try_from(pcm.len()))
            else {
                return;
            };
            let bytes = pcm.as_ptr().cast::<c_void>();
            with_device(|class| {
                // SAFETY: `play:bytes:length:` copies `length` bytes from `bytes` before it returns.
                let _: () = unsafe { msg_send![class, play: stream, bytes: bytes, length: length] };
            });
        }
    }

    /// PCM recorded on `stream`: s16le, mono, 48 kHz, any number of samples.
    ///
    /// # Safety
    /// `pcm` points at `length` readable bytes, or `length` is 0.
    #[unsafe(no_mangle)]
    unsafe extern "C" fn ratspeak_audio_captured(stream: i32, pcm: *const u8, length: usize) {
        let Ok(stream) = u32::try_from(stream) else {
            return;
        };
        if pcm.is_null() || length == 0 {
            return;
        }
        // SAFETY: the caller's contract above.
        audio::captured(stream, unsafe { std::slice::from_raw_parts(pcm, length) });
    }

    /// `frames` 20 ms frames of `stream` have played in all since its open.
    #[unsafe(no_mangle)]
    extern "C" fn ratspeak_audio_played(stream: i32, frames: i64) {
        let (Ok(stream), Ok(frames)) = (u32::try_from(stream), u64::try_from(frames)) else {
            return;
        };
        audio::report(Report::Played { stream, frames });
    }

    /// iOS took the audio from `stream`, or its microphone failed.
    #[unsafe(no_mangle)]
    extern "C" fn ratspeak_audio_interrupted(stream: i32) {
        let Ok(stream) = u32::try_from(stream) else {
            return;
        };
        audio::report(Report::Interrupted { stream });
    }

    /// A call's counts since its open, every few seconds and as it closes.
    ///
    /// # Safety
    /// `output` is a NUL-terminated string valid for this call.
    #[allow(clippy::too_many_arguments)]
    #[unsafe(no_mangle)]
    unsafe extern "C" fn ratspeak_audio_stats(
        stream_in: i32,
        stream_out: i32,
        played: i64,
        underruns: i64,
        dropped: i64,
        restarts: i64,
        closed: bool,
        scheduled: i64,
        output: *const c_char,
        volume: i32,
    ) {
        let count = |value: i64| u64::try_from(value).unwrap_or(0);
        let output = (!output.is_null())
            // SAFETY: the caller's contract above.
            .then(|| unsafe { CStr::from_ptr(output) }.to_string_lossy())
            .map_or("none", |kind| crate::audio_device::output_kind(&kind));
        audio::call_counts(PlatformCounts {
            stream_in,
            stream_out,
            played: count(played),
            underruns: count(underruns),
            dropped: count(dropped),
            restarts: count(restarts),
            closed,
            output: Some(OutputUse {
                scheduled: count(scheduled),
                kind: output,
                volume: u8::try_from(volume).ok().filter(|volume| *volume <= 100),
            }),
        });
    }

    /// Whether the call records from the microphone: the call screen says "No microphone"
    /// while it does not.
    #[unsafe(no_mangle)]
    extern "C" fn ratspeak_audio_call_microphone(available: bool) {
        if let Some(app) = APP.get() {
            let _ = app.emit(MICROPHONE_EVENT, CallMicrophone { available });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn purposes_have_the_codes_swift_opens() {
        let swift = include_str!("../gen/apple/Sources/ratspeak/RatspeakAudioDevice.swift");
        for (purpose, constant) in [
            (AudioPurpose::Call, "call"),
            (AudioPurpose::MemoRecord, "memoRecord"),
            (AudioPurpose::MemoPlay, "memoPlay"),
        ] {
            let declared = format!("static let {constant} = {}\n", purpose_code(purpose));
            assert!(swift.contains(&declared), "{declared}");
        }
    }
}
