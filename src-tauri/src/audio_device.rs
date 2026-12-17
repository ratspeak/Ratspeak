//! This window as the host's audio device. Where the host runs with no
//! microphone or speaker of its own (Android's `:network`, iOS's packet
//! tunnel), this connection attaches as its device, and the host opens and
//! closes streams of 20 ms frames, s16le mono at 48 kHz. What records and
//! plays is the platform's (`android_audio`, `ios_audio`); this holds what
//! both share: which opens the device takes, recorded PCM cut into whole
//! frames, its reports to the host, one in flight at a time, and a call's
//! counts, which it logs and reports every few seconds and as it closes.

use std::collections::VecDeque;
use std::time::{Duration, Instant};

use ratspeak_ipc_client::api::voice::{AudioClose, AudioDeviceStats, AudioOpen, AudioPurpose};
use serde::{Deserialize, Serialize};

/// A stream the host did not open.
pub(crate) const NONE: i32 = -1;
/// What the device records and plays.
const PCM: (u32, u16, u32) = (48_000, 1, 20);
/// One frame: 960 samples of 16 bits.
pub(crate) const FRAME_BYTES: usize = 960 * 2;

// Call tones and the call's route belong to the process holding the call's
// audio, so the window answers `voice_ringtone_*` and `voice_call_audio_route`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum RingtoneMode {
    Incoming,
    Outgoing,
    Timeout,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum RouteAction {
    Prime,
    Start,
    Stop,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct RouteArgs {
    action: RouteAction,
    #[serde(default)]
    role: Option<String>,
    #[serde(default)]
    session_token: Option<String>,
}

impl RingtoneMode {
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Incoming => "incoming",
            Self::Outgoing => "outgoing",
            Self::Timeout => "timeout",
        }
    }
}

/// The route's arguments as the platform takes them, or none for an oversized one.
pub(crate) fn route_call(args: RouteArgs) -> Option<(&'static str, String, String)> {
    let bounded = |value: &Option<String>| value.as_ref().is_none_or(|value| value.len() <= 128);
    if !bounded(&args.role) || !bounded(&args.session_token) {
        return None;
    }
    let action = match args.action {
        RouteAction::Prime => "prime",
        RouteAction::Start => "start",
        RouteAction::Stop => "stop",
    };
    Some((
        action,
        args.role.unwrap_or_else(|| "earpiece".into()),
        args.session_token.unwrap_or_default(),
    ))
}

/// The kinds of output the page draws: the phone's earpiece and speaker, then devices.
const OUTPUT_KINDS: [&str; 7] = [
    "receiver",
    "speaker",
    "headphones",
    "bluetooth",
    "car",
    "usb",
    "other",
];
const OUTPUTS_MAX: usize = 16;

/// The outputs a call can use, as the platform lists them for the page's Audio sheet.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct AudioOutputs {
    #[serde(default)]
    pub(crate) outputs: Vec<AudioOutput>,
    #[serde(default)]
    pub(crate) current: Option<String>,
    /// The route the call holds now (iOS): earpiece, speaker, receiver or a listed id, as the page
    /// chose it or as the system moved it (CallKit's speaker button, a new headset).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) role: Option<String>,
    /// The output's volume (iOS), in hundredths: iOS keeps one per route, so a speaker can be
    /// nearly silent while the earpiece is loud.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) volume: Option<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct AudioOutput {
    pub(crate) id: String,
    pub(crate) kind: String,
    pub(crate) name: String,
}

impl AudioOutputs {
    /// The platform's JSON, bounded as a route's role is: an id or name over 128 bytes, or a
    /// repeated id, drops its output; an unknown kind reads as other; a current or role not
    /// listed is none.
    pub(crate) fn parse(json: &str) -> Self {
        let Ok(raw) = serde_json::from_str::<AudioOutputs>(json) else {
            return Self::default();
        };
        let fits = |value: &str| !value.is_empty() && value.len() <= 128;
        let mut outputs: Vec<AudioOutput> = Vec::new();
        for mut output in raw.outputs {
            if outputs.len() == OUTPUTS_MAX {
                break;
            }
            if !fits(&output.id) || !fits(&output.name) || outputs.iter().any(|o| o.id == output.id)
            {
                continue;
            }
            if !OUTPUT_KINDS.contains(&output.kind.as_str()) {
                output.kind = "other".into();
            }
            outputs.push(output);
        }
        let current = raw
            .current
            .filter(|id| outputs.iter().any(|output| &output.id == id));
        let role = raw.role.filter(|role| {
            ["earpiece", "speaker", "receiver"].contains(&role.as_str())
                || outputs.iter().any(|output| &output.id == role)
        });
        Self {
            outputs,
            current,
            role,
            volume: raw.volume.filter(|volume| *volume <= 100),
        }
    }

    /// The role for a log: never a device's id.
    #[cfg(any(target_os = "ios", test))]
    pub(crate) fn role_kind(&self) -> &'static str {
        Self::kind_of(self.role.as_deref())
    }

    /// The output in use for a log: its kind, never its id or name.
    #[cfg(any(target_os = "ios", test))]
    pub(crate) fn current_kind(&self) -> &'static str {
        let current = self.current.as_deref();
        self.outputs
            .iter()
            .find(|output| Some(output.id.as_str()) == current)
            .and_then(|output| {
                OUTPUT_KINDS
                    .iter()
                    .copied()
                    .find(|kind| *kind == output.kind)
            })
            .unwrap_or("none")
    }

    #[cfg(any(target_os = "ios", test))]
    pub(crate) fn volume_percent(&self) -> i64 {
        self.volume.map_or(-1, i64::from)
    }

    #[cfg(any(target_os = "ios", test))]
    fn kind_of(role: Option<&str>) -> &'static str {
        match role {
            Some("earpiece") => "earpiece",
            Some("speaker") => "speaker",
            Some("receiver") => "receiver",
            Some(_) => "device",
            None => "none",
        }
    }
}

/// What the host asks of the device. They run in order on the device's own
/// thread: they take the platform's audio and start or join its threads,
/// which the shell's event loop must not wait on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Control {
    Open {
        purpose: AudioPurpose,
        stream_in: i32,
        stream_out: i32,
    },
    Close {
        stream_in: i32,
        stream_out: i32,
    },
    /// The connection went: a call waits muted for the next attach, a voice
    /// message ends.
    Detached,
    /// A frame of `stream_out`, behind the open that made its stream.
    Play {
        stream: u32,
        pcm: Vec<u8>,
    },
}

/// What the device opens for an `audio_open`, if it is in the device's format.
pub(crate) fn device_open(open: &AudioOpen) -> Option<Control> {
    if (open.sample_rate, open.channels, open.frame_ms) != PCM {
        return None;
    }
    Some(Control::Open {
        purpose: open.purpose,
        stream_in: stream_id(open.stream_in),
        stream_out: stream_id(open.stream_out),
    })
}

pub(crate) fn device_close(close: &AudioClose) -> Control {
    Control::Close {
        stream_in: stream_id(close.stream_in),
        stream_out: stream_id(close.stream_out),
    }
}

pub(crate) fn stream_id(stream: Option<u32>) -> i32 {
    stream
        .and_then(|stream| i32::try_from(stream).ok())
        .unwrap_or(NONE)
}

/// Whether a `host_state` payload has a host attached, and the device's
/// `Detached` when it lost one: losing the host closes every stream it opened.
pub(crate) fn host_state(was_attached: bool, state: &serde_json::Value) -> (bool, Option<Control>) {
    let attached = matches!(
        state["state"].as_str(),
        Some("starting" | "switching" | "ready")
    );
    (
        attached,
        (was_attached && !attached).then_some(Control::Detached),
    )
}

/// What records and plays for this window on its platform.
pub(crate) trait Backend: Sync + 'static {
    fn open(&self, purpose: AudioPurpose, stream_in: i32, stream_out: i32);
    fn close(&self, stream_in: i32, stream_out: i32);
    fn detached(&self);
    /// A frame of `stream_out`: queue it, never wait.
    fn play(&self, stream: u32, pcm: &[u8]);
}

/// The device's thread. The host's frames take the same queue as its opens:
/// an open takes the platform's audio for tens of milliseconds, and a frame
/// that overtook it found no stream and was dropped, so the device never
/// played what the host counted as sent.
pub(crate) struct DeviceThread(std::sync::mpsc::Sender<Control>);

impl DeviceThread {
    pub(crate) fn spawn(backend: &'static dyn Backend) -> Option<Self> {
        let (sender, receiver) = std::sync::mpsc::channel();
        std::thread::Builder::new()
            .name("ratspeak-audio".into())
            .spawn(move || {
                while let Ok(next) = receiver.recv() {
                    match next {
                        Control::Open {
                            purpose,
                            stream_in,
                            stream_out,
                        } => backend.open(purpose, stream_in, stream_out),
                        Control::Close {
                            stream_in,
                            stream_out,
                        } => backend.close(stream_in, stream_out),
                        Control::Detached => backend.detached(),
                        Control::Play { stream, pcm } => backend.play(stream, &pcm),
                    }
                }
            })
            .ok()?;
        Some(Self(sender))
    }

    pub(crate) fn control(&self, control: Control) {
        let _ = self.0.send(control);
    }

    pub(crate) fn frame(&self, stream: u32, pcm: Vec<u8>) {
        self.control(Control::Play { stream, pcm });
    }
}

/// Recorded PCM into the host's whole frames, whatever lengths the platform
/// delivers: Android reads whole frames, iOS's tap what the hardware gives.
/// What is left waits for the next delivery on the same stream.
#[derive(Debug, Default)]
pub(crate) struct Framer {
    stream: Option<u32>,
    pending: Vec<u8>,
}

impl Framer {
    pub(crate) const fn new() -> Self {
        Self {
            stream: None,
            pending: Vec::new(),
        }
    }

    pub(crate) fn push(&mut self, stream: u32, pcm: &[u8]) -> Vec<Vec<u8>> {
        if self.stream != Some(stream) {
            self.stream = Some(stream);
            self.pending.clear();
        }
        self.pending.extend_from_slice(pcm);
        let whole = self.pending.len() / FRAME_BYTES * FRAME_BYTES;
        let frames = self.pending[..whole]
            .chunks_exact(FRAME_BYTES)
            .map(<[u8]>::to_vec)
            .collect();
        self.pending.drain(..whole);
        frames
    }
}

/// What the device tells the host.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Report {
    /// `frames` of `stream` have played in all since its `audio_open`.
    Played { stream: u32, frames: u64 },
    /// The system took the device's audio from `stream`.
    Interrupted { stream: u32 },
    /// A call's counts (`audio_stats`).
    Stats(AudioDeviceStats),
}

/// How often a running call's counts are logged and reported.
pub(crate) const STATS_EVERY: Duration = Duration::from_secs(5);

/// What the platform counted for a call's streams since their open.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct PlatformCounts {
    pub(crate) stream_in: i32,
    pub(crate) stream_out: i32,
    pub(crate) played: u64,
    pub(crate) underruns: u64,
    pub(crate) dropped: u64,
    pub(crate) restarts: u64,
    pub(crate) closed: bool,
    /// What iOS tells beside the counts.
    pub(crate) output: Option<OutputUse>,
}

/// Where a call plays (iOS): frames handed to the player (`played` counts those the hardware
/// played out), the output's kind and its volume in hundredths.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct OutputUse {
    pub(crate) scheduled: u64,
    pub(crate) kind: &'static str,
    pub(crate) volume: Option<u8>,
}

/// An output's kind as the platform names it, bounded to the kinds a log may carry.
#[cfg(any(target_os = "ios", test))]
pub(crate) fn output_kind(kind: &str) -> &'static str {
    OUTPUT_KINDS
        .iter()
        .copied()
        .chain(["none"])
        .find(|known| *known == kind)
        .unwrap_or("other")
}

/// A call's streams on this device: what reached it from the host and what it
/// recorded and sent, joined with the platform's counts into the device's
/// `audio_stats`. A voice message's streams are not counted.
#[derive(Debug, Default)]
pub(crate) struct CallCounts {
    streams: Option<(Option<u32>, Option<u32>)>,
    received: u64,
    captured: u64,
    unsent: u64,
    last: Option<Instant>,
}

impl CallCounts {
    pub(crate) const fn new() -> Self {
        Self {
            streams: None,
            received: 0,
            captured: 0,
            unsent: 0,
            last: None,
        }
    }

    /// The host opened streams: a call's start counting afresh.
    pub(crate) fn opened(&mut self, open: &AudioOpen) {
        *self = Self::new();
        if open.purpose == AudioPurpose::Call {
            self.streams = Some((open.stream_in, open.stream_out));
        }
    }

    /// A frame of `stream` from the host.
    pub(crate) fn received(&mut self, stream: u32) {
        if self.streams.is_some_and(|(_, out)| out == Some(stream)) {
            self.received += 1;
        }
    }

    /// A recorded frame of `stream`, and whether the connection took it.
    pub(crate) fn captured(&mut self, stream: u32, sent: bool) {
        if self.streams.is_some_and(|(input, _)| input == Some(stream)) {
            if sent {
                self.captured += 1;
            } else {
                self.unsent += 1;
            }
        }
    }

    /// The platform's counts: the call's `audio_stats` when one is due, every
    /// [`STATS_EVERY`] and as the streams close.
    pub(crate) fn platform(
        &mut self,
        counts: PlatformCounts,
        now: Instant,
    ) -> Option<AudioDeviceStats> {
        let (stream_in, stream_out) = self.streams?;
        if stream_id(stream_in) != counts.stream_in || stream_id(stream_out) != counts.stream_out {
            return None;
        }
        let due = counts.closed
            || self
                .last
                .is_none_or(|last| now.saturating_duration_since(last) >= STATS_EVERY);
        if !due {
            return None;
        }
        self.last = Some(now);
        Some(AudioDeviceStats {
            stream_in,
            stream_out,
            received: self.received,
            played: counts.played,
            underruns: counts.underruns,
            dropped: counts.dropped,
            captured: self.captured,
            unsent: self.unsent,
            restarts: counts.restarts,
            closed: counts.closed,
        })
    }
}

/// The device's reports, one in flight at a time. A played count waiting to
/// go is replaced by its stream's newer one, so a device may report every
/// buffer and the host still hears the last count.
#[derive(Debug, Default)]
pub(crate) struct Reports {
    queue: VecDeque<Report>,
    sending: bool,
    played: Option<(u32, u64)>,
    interrupted: Option<u32>,
}

impl Reports {
    pub(crate) const fn new() -> Self {
        Self {
            queue: VecDeque::new(),
            sending: false,
            played: None,
            interrupted: None,
        }
    }

    /// Queues `report`; the report to send now when none is in flight.
    pub(crate) fn offer(&mut self, report: Report) -> Option<Report> {
        match report {
            Report::Played { stream, frames } => {
                if self
                    .played
                    .is_some_and(|(last, count)| last == stream && count >= frames)
                {
                    return None;
                }
                self.played = Some((stream, frames));
                let waiting = self.queue.iter_mut().find_map(|queued| match queued {
                    Report::Played { stream: on, frames } if *on == stream => Some(frames),
                    _ => None,
                });
                match waiting {
                    Some(waiting) => *waiting = frames,
                    None => self.queue.push_back(report),
                }
            }
            Report::Interrupted { stream } => {
                if self.interrupted == Some(stream) {
                    return None;
                }
                self.interrupted = Some(stream);
                self.queue.push_back(report);
            }
            // A newer count replaces one still waiting for the same streams.
            Report::Stats(stats) => {
                let waiting = self.queue.iter_mut().find_map(|queued| match queued {
                    Report::Stats(waiting)
                        if (waiting.stream_in, waiting.stream_out)
                            == (stats.stream_in, stats.stream_out) =>
                    {
                        Some(waiting)
                    }
                    _ => None,
                });
                match waiting {
                    Some(waiting) => *waiting = stats,
                    None => self.queue.push_back(report),
                }
            }
        }
        if self.sending {
            return None;
        }
        self.next()
    }

    /// The report in flight is done; the next to send, if any.
    pub(crate) fn sent(&mut self) -> Option<Report> {
        self.next()
    }

    /// What goes now; nothing is in flight once the queue is empty.
    fn next(&mut self) -> Option<Report> {
        let next = self.queue.pop_front();
        self.sending = next.is_some();
        next
    }
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub(crate) mod device {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Mutex, MutexGuard, OnceLock};

    use ratspeak_ipc_client::api::events;
    use ratspeak_ipc_client::api::voice::{
        ReportAudioInterrupted, ReportAudioPlayed, ReportAudioStats,
    };
    use ratspeak_shell::{EventEnvelope, Shell};
    use tauri::{AppHandle, Listener, Manager};

    pub(crate) use super::Backend;
    use super::*;

    static APP: OnceLock<AppHandle> = OnceLock::new();
    static DEVICE: OnceLock<DeviceThread> = OnceLock::new();
    static ATTACHED: AtomicBool = AtomicBool::new(false);
    static FRAMER: Mutex<Framer> = Mutex::new(Framer::new());
    static REPORTS: Mutex<Reports> = Mutex::new(Reports::new());
    static CALL: Mutex<CallCounts> = Mutex::new(CallCounts::new());

    pub(crate) fn install(app: &AppHandle, backend: &'static dyn Backend) {
        let _ = APP.set(app.clone());
        if DEVICE.get().is_some() {
            return;
        }
        let Some(device) = DeviceThread::spawn(backend) else {
            return;
        };
        let _ = DEVICE.set(device);
        // The link attaches on every connection; a paused window's reconnect
        // keeps the state it showed, so no state event could say when.
        if let Some(shell) = app.try_state::<Shell>() {
            shell.link.set_audio_device(true);
            on_state(&shell.state_json());
        }
        app.listen_any(ratspeak_shell::HOST_STATE_EVENT, move |event| {
            on_state(&serde_json::from_str(event.payload()).unwrap_or_default());
        });
        ratspeak_shell::observe(app, |_app, event| on_event(event));
        ratspeak_shell::on_stream(app, |_app, stream, data| {
            lock(&CALL).received(stream);
            if let Some(device) = DEVICE.get() {
                device.frame(stream, data);
            }
        });
    }

    fn on_state(state: &serde_json::Value) {
        let mut detached = None;
        let _ = ATTACHED.fetch_update(Ordering::SeqCst, Ordering::SeqCst, |was| {
            let (attached, lost) = host_state(was, state);
            detached = lost;
            Some(attached)
        });
        if let Some(detached) = detached {
            control(detached);
        }
    }

    fn on_event(event: &EventEnvelope) {
        if let Some(Ok(open)) = ratspeak_ipc_client::event_payload::<events::AudioOpen>(event) {
            lock(&CALL).opened(&open);
            match device_open(&open) {
                Some(open) => control(open),
                None => tracing::warn!(reason = "audio_format", "audio streams refused"),
            }
        } else if let Some(Ok(close)) =
            ratspeak_ipc_client::event_payload::<events::AudioClose>(event)
        {
            control(device_close(&close));
        }
    }

    fn control(control: Control) {
        if let Some(device) = DEVICE.get() {
            device.control(control);
        }
    }

    fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
        mutex.lock().unwrap_or_else(|error| error.into_inner())
    }

    /// PCM the platform recorded on `stream`; the host gets it in whole frames.
    pub(crate) fn captured(stream: u32, pcm: &[u8]) {
        let Some(app) = APP.get() else {
            return;
        };
        let frames = lock(&FRAMER).push(stream, pcm);
        for frame in frames {
            let sent = ratspeak_shell::send_stream(app, stream, frame);
            lock(&CALL).captured(stream, sent);
        }
    }

    /// The platform's counts for a call's streams: logged, and reported to
    /// the host, every few seconds and as they close.
    pub(crate) fn call_counts(counts: PlatformCounts) {
        let Some(stats) = lock(&CALL).platform(counts, std::time::Instant::now()) else {
            return;
        };
        let output = counts.output;
        tracing::info!(
            stream_in = counts.stream_in,
            stream_out = counts.stream_out,
            received = stats.received,
            scheduled = output.map(|output| output.scheduled),
            played = stats.played,
            underruns = stats.underruns,
            dropped = stats.dropped,
            captured = stats.captured,
            unsent = stats.unsent,
            restarts = stats.restarts,
            closed = stats.closed,
            output = output.map(|output| output.kind),
            volume = output.and_then(|output| output.volume),
            "call audio device"
        );
        report(Report::Stats(stats));
    }

    pub(crate) fn report(report: Report) {
        if let Some(first) = lock(&REPORTS).offer(report) {
            tauri::async_runtime::spawn(send_reports(first));
        }
    }

    async fn send_reports(mut next: Report) {
        loop {
            if let Some(shell) = APP.get().and_then(|app| app.try_state::<Shell>()) {
                let (command, sent) = match next {
                    Report::Played { stream, frames } => (
                        "audio_played",
                        shell
                            .link
                            .invoke(&ReportAudioPlayed { stream, frames })
                            .await
                            .map(drop),
                    ),
                    Report::Interrupted { stream } => (
                        "audio_interrupted",
                        shell
                            .link
                            .invoke(&ReportAudioInterrupted { stream })
                            .await
                            .map(drop),
                    ),
                    Report::Stats(stats) => (
                        "audio_stats",
                        shell
                            .link
                            .invoke(&ReportAudioStats { stats })
                            .await
                            .map(drop),
                    ),
                };
                if let Err(error) = sent {
                    tracing::debug!(call = command, code = %error.code, "audio report failed");
                }
            }
            match lock(&REPORTS).sent() {
                Some(report) => next = report,
                None => return,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn open(purpose: AudioPurpose, format: (u32, u16, u32)) -> AudioOpen {
        AudioOpen {
            stream_in: Some(3),
            stream_out: None,
            purpose,
            sample_rate: format.0,
            channels: format.1,
            frame_ms: format.2,
        }
    }

    #[test]
    fn only_the_devices_own_format_opens_and_absent_streams_are_none() {
        assert_eq!(
            device_open(&open(AudioPurpose::MemoRecord, PCM)),
            Some(Control::Open {
                purpose: AudioPurpose::MemoRecord,
                stream_in: 3,
                stream_out: NONE,
            })
        );
        assert!(device_open(&open(AudioPurpose::Call, (44_100, 1, 20))).is_none());
        assert!(device_open(&open(AudioPurpose::Call, (48_000, 2, 20))).is_none());
        assert!(device_open(&open(AudioPurpose::Call, (48_000, 1, 10))).is_none());
        assert_eq!(stream_id(Some(u32::MAX)), NONE);
        assert_eq!(
            device_close(&AudioClose {
                stream_in: None,
                stream_out: Some(9),
                reason: None,
            }),
            Control::Close {
                stream_in: NONE,
                stream_out: 9,
            }
        );
    }

    #[test]
    fn only_losing_an_attached_host_detaches_the_device() {
        let state = |name: &str| serde_json::json!({ "state": name });
        for name in ["starting", "switching", "ready"] {
            assert_eq!(host_state(false, &state(name)), (true, None), "{name}");
            assert_eq!(host_state(true, &state(name)), (true, None), "{name}");
        }
        for name in ["connecting", "unavailable", "stopped"] {
            assert_eq!(
                host_state(true, &state(name)),
                (false, Some(Control::Detached)),
                "{name}"
            );
            assert_eq!(host_state(false, &state(name)), (false, None), "{name}");
        }
        assert_eq!(
            host_state(true, &serde_json::Value::Null),
            (false, Some(Control::Detached))
        );
    }

    fn pcm(samples: std::ops::Range<i16>) -> Vec<u8> {
        samples.flat_map(i16::to_le_bytes).collect()
    }

    #[test]
    fn recorded_pcm_reaches_the_host_in_whole_frames_in_order() {
        let mut framer = Framer::new();
        let all = pcm(0..2_500);
        // A tap's odd sizes, a split sample included.
        let mut frames = framer.push(5, &all[..1_001]);
        assert!(frames.is_empty(), "half a frame waits");
        frames.extend(framer.push(5, &all[1_001..4_100]));
        frames.extend(framer.push(5, &all[4_100..]));
        assert_eq!(frames.len(), 2);
        assert!(frames.iter().all(|frame| frame.len() == FRAME_BYTES));
        assert_eq!(frames.concat(), all[..2 * FRAME_BYTES]);
        let tail = &all[2 * FRAME_BYTES..];
        let fill = &all[..FRAME_BYTES - tail.len()];
        assert_eq!(
            framer.push(5, fill),
            [[tail, fill].concat()],
            "the rest leads the next frame"
        );

        // Android's whole frames pass straight through.
        let mut framer = Framer::new();
        let frame = &all[..FRAME_BYTES];
        assert_eq!(framer.push(7, frame), [frame.to_vec()]);
        assert_eq!(framer.push(7, frame), [frame.to_vec()]);
        assert!(framer.pending.is_empty());
    }

    #[test]
    fn a_new_stream_starts_its_frames_afresh() {
        let mut framer = Framer::new();
        let all = pcm(0..960);
        assert!(framer.push(1, &all[..1_000]).is_empty());
        let frames = framer.push(2, &all);
        assert_eq!(
            frames,
            std::slice::from_ref(&all),
            "nothing of stream 1 leads stream 2"
        );
        assert!(framer.push(2, &all[..FRAME_BYTES - 1]).is_empty());
        assert_eq!(
            framer.pending.len(),
            FRAME_BYTES - 1,
            "only a part frame waits"
        );
    }

    /// A platform device as Kotlin's and Swift's are: an open takes a while,
    /// and a frame for a stream it has not opened is dropped.
    #[derive(Default)]
    struct SlowDevice {
        open: std::sync::Mutex<i32>,
        seen: std::sync::Mutex<Vec<String>>,
    }

    impl SlowDevice {
        fn note(&self, what: String) {
            self.seen.lock().unwrap().push(what);
        }
    }

    impl Backend for SlowDevice {
        fn open(&self, _purpose: AudioPurpose, _stream_in: i32, stream_out: i32) {
            std::thread::sleep(std::time::Duration::from_millis(60));
            *self.open.lock().unwrap() = stream_out;
            self.note(format!("open {stream_out}"));
        }

        fn close(&self, _stream_in: i32, stream_out: i32) {
            *self.open.lock().unwrap() = NONE;
            self.note(format!("close {stream_out}"));
        }

        fn detached(&self) {
            self.note("detached".into());
        }

        fn play(&self, stream: u32, pcm: &[u8]) {
            let open = *self.open.lock().unwrap();
            let fate = if i64::from(open) == i64::from(stream) {
                "play"
            } else {
                "dropped"
            };
            self.note(format!("{fate} {stream} {}", pcm[0]));
        }
    }

    #[test]
    fn frames_the_host_sends_with_their_open_play_after_it() {
        let device: &'static SlowDevice = Box::leak(Box::default());
        let thread = DeviceThread::spawn(device).unwrap();
        // The host opens a voice message's stream and sends its lead at once.
        thread.control(Control::Open {
            purpose: AudioPurpose::MemoPlay,
            stream_in: NONE,
            stream_out: 7,
        });
        for first in 0..3u8 {
            thread.frame(7, vec![first; FRAME_BYTES]);
        }
        thread.control(Control::Close {
            stream_in: NONE,
            stream_out: 7,
        });
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while device.seen.lock().unwrap().len() < 5 {
            assert!(
                std::time::Instant::now() < deadline,
                "the device thread stalled"
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        assert_eq!(
            *device.seen.lock().unwrap(),
            ["open 7", "play 7 0", "play 7 1", "play 7 2", "close 7"],
            "no frame overtakes the open that makes its stream"
        );
    }

    fn played(stream: u32, frames: u64) -> Report {
        Report::Played { stream, frames }
    }

    #[test]
    fn played_counts_go_one_at_a_time_and_the_last_always_goes() {
        let mut reports = Reports::new();
        assert_eq!(reports.offer(played(4, 1)), Some(played(4, 1)));
        assert_eq!(reports.offer(played(4, 2)), None, "one in flight");
        assert_eq!(reports.offer(played(4, 3)), None);
        assert_eq!(reports.offer(played(4, 3)), None);
        assert_eq!(reports.offer(played(4, 2)), None, "counts never go back");
        assert_eq!(
            reports.sent(),
            Some(played(4, 3)),
            "the newest replaced the waiting one"
        );
        assert_eq!(reports.sent(), None);
        assert_eq!(reports.offer(played(4, 3)), None, "already sent");
        assert_eq!(reports.offer(played(4, 4)), Some(played(4, 4)));
        assert_eq!(reports.sent(), None);
        // A new stream counts from its own open.
        assert_eq!(reports.offer(played(6, 1)), Some(played(6, 1)));
    }

    #[test]
    fn an_interruption_goes_once_after_the_counts_before_it() {
        let mut reports = Reports::new();
        assert_eq!(reports.offer(played(4, 1)), Some(played(4, 1)));
        assert_eq!(reports.offer(played(4, 7)), None);
        let interrupted = Report::Interrupted { stream: 4 };
        assert_eq!(reports.offer(interrupted), None);
        assert_eq!(reports.offer(interrupted), None);
        assert_eq!(reports.offer(played(9, 2)), None);
        assert_eq!(reports.sent(), Some(played(4, 7)));
        assert_eq!(reports.sent(), Some(interrupted));
        assert_eq!(reports.sent(), Some(played(9, 2)));
        assert_eq!(reports.sent(), None);
        assert_eq!(reports.offer(interrupted), None, "told once");
        let next = Report::Interrupted { stream: 10 };
        assert_eq!(reports.offer(next), Some(next));
    }

    fn platform(closed: bool, played: u64) -> PlatformCounts {
        PlatformCounts {
            stream_in: 4,
            stream_out: 5,
            played,
            underruns: 1,
            dropped: 2,
            restarts: 3,
            closed,
            output: None,
        }
    }

    #[test]
    fn a_calls_counts_join_the_platforms_every_few_seconds_and_at_its_close() {
        let mut call = CallCounts::new();
        let start = Instant::now();
        let mut memo = open(AudioPurpose::MemoRecord, PCM);
        memo.stream_in = Some(4);
        memo.stream_out = Some(5);
        call.opened(&memo);
        call.received(5);
        assert_eq!(
            call.platform(platform(true, 1), start),
            None,
            "a memo is not counted"
        );

        let mut opened = open(AudioPurpose::Call, PCM);
        opened.stream_in = Some(4);
        opened.stream_out = Some(5);
        call.opened(&opened);
        call.received(5);
        call.received(5);
        call.received(4);
        call.captured(4, true);
        call.captured(4, false);
        call.captured(5, true);
        let first = call
            .platform(platform(false, 2), start)
            .expect("the first is due");
        assert_eq!(
            first,
            AudioDeviceStats {
                stream_in: Some(4),
                stream_out: Some(5),
                received: 2,
                played: 2,
                underruns: 1,
                dropped: 2,
                captured: 1,
                unsent: 1,
                restarts: 3,
                closed: false,
            }
        );
        assert_eq!(
            call.platform(platform(false, 3), start + Duration::from_secs(1)),
            None
        );
        assert!(call
            .platform(platform(false, 4), start + STATS_EVERY)
            .is_some());
        let closed = call
            .platform(
                platform(true, 5),
                start + STATS_EVERY + Duration::from_secs(1),
            )
            .expect("the close always goes");
        assert!(closed.closed);
        let mut other = platform(true, 5);
        other.stream_out = 9;
        assert_eq!(
            call.platform(other, start + STATS_EVERY * 9),
            None,
            "another opening's"
        );

        call.opened(&opened);
        assert_eq!(
            call.platform(platform(false, 0), start + STATS_EVERY * 9)
                .map(|stats| stats.received),
            Some(0),
            "a new open counts afresh"
        );
    }

    #[test]
    fn a_waiting_call_count_is_replaced_by_its_newer_one() {
        let mut reports = Reports::new();
        let stats = |played| {
            Report::Stats(AudioDeviceStats {
                stream_in: Some(4),
                stream_out: Some(5),
                played,
                ..AudioDeviceStats::default()
            })
        };
        assert_eq!(reports.offer(played(5, 1)), Some(played(5, 1)));
        assert_eq!(reports.offer(stats(1)), None);
        assert_eq!(reports.offer(stats(2)), None);
        assert_eq!(reports.sent(), Some(stats(2)));
        assert_eq!(reports.sent(), None);
    }

    #[test]
    fn outputs_are_bounded_as_the_page_reads_them() {
        let long = "x".repeat(129);
        let json = serde_json::json!({
            "outputs": [
                { "id": "receiver", "kind": "receiver", "name": "iPhone" },
                { "id": "speaker", "kind": "speaker", "name": "Speaker" },
                { "id": "A1:B2", "kind": "bluetooth", "name": "AirPods Pro" },
                { "id": "A1:B2", "kind": "bluetooth", "name": "Again" },
                { "id": long, "kind": "usb", "name": "Too long" },
                { "id": "dock", "kind": "hdmi", "name": "Dock" },
                { "id": "blank", "kind": "car", "name": "" },
            ],
            "current": "A1:B2",
        })
        .to_string();
        let outputs = AudioOutputs::parse(&json);
        let listed: Vec<_> = outputs
            .outputs
            .iter()
            .map(|o| (o.id.as_str(), o.kind.as_str()))
            .collect();
        assert_eq!(
            listed,
            [
                ("receiver", "receiver"),
                ("speaker", "speaker"),
                ("A1:B2", "bluetooth"),
                ("dock", "other"),
            ]
        );
        assert_eq!(outputs.current.as_deref(), Some("A1:B2"));
        let gone = AudioOutputs::parse(r#"{"outputs":[],"current":"A1:B2"}"#);
        assert_eq!(gone, AudioOutputs::default());
        assert_eq!(AudioOutputs::parse("not json"), AudioOutputs::default());
        let many: Vec<_> = (0..20)
            .map(|i| serde_json::json!({ "id": format!("d{i}"), "kind": "usb", "name": "USB" }))
            .collect();
        let many = serde_json::json!({ "outputs": many }).to_string();
        assert_eq!(AudioOutputs::parse(&many).outputs.len(), OUTPUTS_MAX);
    }

    #[test]
    fn the_route_the_call_holds_is_a_role_or_a_listed_output() {
        let with = |role: &str| {
            AudioOutputs::parse(
                &serde_json::json!({
                    "outputs": [{ "id": "A1:B2", "kind": "bluetooth", "name": "AirPods" }],
                    "role": role,
                })
                .to_string(),
            )
            .role
        };
        for role in ["earpiece", "speaker", "receiver", "A1:B2"] {
            assert_eq!(with(role).as_deref(), Some(role));
        }
        assert_eq!(with("C3:D4"), None, "a device that went");
        assert_eq!(with("Speaker"), None);
        let none = AudioOutputs::parse(r#"{"outputs":[]}"#);
        assert_eq!(none.role, None);
        assert!(
            !serde_json::to_string(&none).unwrap().contains("role"),
            "Android sends none"
        );
    }

    #[test]
    fn the_outputs_carry_the_volume_and_log_kinds_never_ids() {
        let outputs = AudioOutputs::parse(
            &serde_json::json!({
                "outputs": [
                    { "id": "speaker", "kind": "speaker", "name": "Speaker" },
                    { "id": "A1:B2", "kind": "bluetooth", "name": "AirPods" },
                ],
                "current": "speaker",
                "role": "A1:B2",
                "volume": 6,
            })
            .to_string(),
        );
        assert_eq!(outputs.volume, Some(6));
        assert_eq!(outputs.volume_percent(), 6);
        assert_eq!(outputs.current_kind(), "speaker");
        assert_eq!(outputs.role_kind(), "device", "never the device's id");
        let page = serde_json::to_value(&outputs).unwrap();
        assert_eq!(page["volume"], 6, "the page hears the volume");
        let loud = AudioOutputs::parse(r#"{"outputs":[],"volume":101}"#);
        assert_eq!(loud.volume, None, "out of range");
        assert_eq!(loud.volume_percent(), -1);
        assert_eq!(loud.current_kind(), "none");
        assert_eq!(output_kind("receiver"), "receiver");
        assert_eq!(output_kind("none"), "none");
        assert_eq!(
            output_kind("AirPods Pro"),
            "other",
            "a name is never logged"
        );
    }

    #[test]
    fn the_page_route_arguments_parse_as_it_sends_them() {
        let args: RouteArgs = serde_json::from_value(serde_json::json!({
            "action": "start", "role": "speaker", "session_token": "ab".repeat(16),
        }))
        .unwrap();
        assert_eq!(args.action, RouteAction::Start);
        let stop: RouteArgs = serde_json::from_value(serde_json::json!({
            "action": "stop", "role": null, "session_token": null,
        }))
        .unwrap();
        assert_eq!(stop.action, RouteAction::Stop);
        assert_eq!(
            route_call(stop).map(|(action, role, _)| (action, role)),
            Some(("stop", "earpiece".into()))
        );
        let oversized: RouteArgs = serde_json::from_value(serde_json::json!({
            "action": "start", "session_token": "a".repeat(129),
        }))
        .unwrap();
        assert!(route_call(oversized).is_none());
        assert_eq!(route_call(args).unwrap().1, "speaker");
        assert!(serde_json::from_value::<RingtoneMode>(serde_json::json!("ring")).is_err());
        assert_eq!(
            serde_json::from_value::<RingtoneMode>(serde_json::json!("timeout"))
                .unwrap()
                .name(),
            "timeout"
        );
    }
}
