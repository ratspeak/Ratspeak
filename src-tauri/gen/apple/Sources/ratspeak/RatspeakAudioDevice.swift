import AVFoundation
import Foundation
import os

private typealias Device = RatspeakAudioDevice

/// Ratspeak as the host's audio device, as `RatspeakAudioDevice.kt` is on Android. The host runs
/// in Ratspeak Core's packet tunnel with no audio of its own and opens streams of 20 ms frames
/// (16-bit mono PCM at 48 kHz) on this window's connection: this records the microphone into
/// `stream_in` and plays `stream_out`. `ios_audio.rs` calls these class methods by name, `open`,
/// `close` and `detached` in order on one thread and `play` from the shell's; recorded PCM, played
/// frames and interruptions go back through `ratspeak_audio_*` (`bindings/ratspeak_audio.h`).
/// Every state change runs on one queue.
@objc(RatspeakAudioDevice)
final class RatspeakAudioDevice: NSObject {
    // The purposes `ios_audio::purpose_code` sends.
    static let call = 0
    static let memoRecord = 1
    static let memoPlay = 2
    static let none: Int32 = -1
    static let sampleRate = 48_000.0
    static let frameSamples = 960

    /// A call drops what arrives past half a second ahead, to keep latency down; a memo keeps ten seconds.
    fileprivate static let callQueueFrames = 25
    fileprivate static let memoQueueFrames = 500
    /// A call's playback waits for 120 ms of audio before it starts, and again after it runs dry
    /// (Ratspeak 1.x's call prebuffer): frames arrive in bursts (60 ms packets, the far side's 100 ms taps).
    fileprivate static let callPrebufferFrames = 6
    /// A call's counts go to the shell this often, and once as its streams close.
    fileprivate static let statsEvery = 2.0
    /// A microphone counts as back once it has delivered for this long; only then do its tries start over.
    fileprivate static let microphoneSettles = 1.0
    /// More configuration restarts than this within `restartWindow` wait `restartBackoff` first.
    fileprivate static let restartBurst = 3
    fileprivate static let restartWindow: UInt64 = 3_000_000_000
    fileprivate static let restartBackoff = 1.0
    /// A microphone that delivers nothing for this long has failed.
    fileprivate static let stallNanoseconds: UInt64 = 3_000_000_000
    /// How long a call CallKit holds waits for CallKit's activation before activating here.
    fileprivate static let callKitWait = 3.0
    /// A call without its microphone tries again after each of these, the input often being
    /// mid-reconfiguration (a route or voice processing change); then when a device comes or goes.
    fileprivate static let microphoneRetries: [Double] = [0.25, 0.5, 1, 2, 4]
    /// Failed tries before the call screen says "No microphone".
    fileprivate static let triesBeforeTelling = 2

    fileprivate static let queue = DispatchQueue(label: "org.ratspeak.audio-device", qos: .userInitiated)
    // Codes only: never the stream or the audio route.
    fileprivate static let log = Logger(subsystem: "org.ratspeak", category: "audio")
    // Only on `queue`.
    nonisolated(unsafe) private static var session: Session?
    nonisolated(unsafe) private static var observers: [NSObjectProtocol] = []
    /// CallKit holds the call, so its session is CallKit's to activate (Apple: never the app's).
    nonisolated(unsafe) private static var callKitCall = false
    /// CallKit activated the session and has not taken it back.
    nonisolated(unsafe) private static var callKitAudio = false
    /// The session was activated here, so it is deactivated here.
    nonisolated(unsafe) private static var activatedHere = false
    nonisolated(unsafe) private static var statsTimer: DispatchSourceTimer?

    /// `audio_open`: streams the host opened (-1 for none); a newer open replaces any older.
    @objc(openPurpose:streamIn:streamOut:)
    static func open(purpose: Int, streamIn: Int32, streamOut: Int32) -> Bool {
        let opened = queue.sync { openStreams(purpose: purpose, streamIn: streamIn, streamOut: streamOut) }
        // A memo with no microphone or speaker ends rather than recording silence.
        if !opened && purpose != call {
            ratspeak_audio_interrupted(purpose == memoPlay ? streamOut : streamIn)
        }
        return opened
    }

    /// `audio_close`: the host ended these streams.
    @objc(closeStreamIn:streamOut:)
    static func close(streamIn: Int32, streamOut: Int32) {
        queue.sync {
            guard let current = session, current.names(streamIn) || current.names(streamOut) else { return }
            end(current)
        }
    }

    /// The connection went away: the host releases this device, and a call goes on muted until it
    /// opens the streams again on the next attach.
    @objc static func detached() {
        queue.sync {
            guard let current = session else { return }
            if current.purpose == call {
                current.stop()
                current.cancelWaits()
                current.streamIn = none
                current.streamOut = none
            } else {
                end(current)
            }
        }
    }

    /// A frame of `stream_out`, from the shell's thread: copied before this returns, then queued.
    @objc(play:bytes:length:)
    static func play(_ stream: Int32, bytes: UnsafeRawPointer, length: Int) {
        guard length > 0 else { return }
        let pcm = Data(bytes: bytes, count: length)
        queue.async {
            guard let current = session, current.streamOut == stream else { return }
            current.offer(pcm)
        }
    }

    // MARK: From RatspeakCallKit

    /// Whether CallKit holds a call. One it lets go of while a call waits on it starts here.
    @objc(callKitManages:)
    static func callKitManages(_ managed: Bool) {
        queue.async {
            guard callKitCall != managed else { return }
            callKitCall = managed
            if !managed {
                callKitAudio = false
                if let current = session, current.waitingForCallKit { startWithoutCallKit(current) }
            }
        }
    }

    /// The call's category before CallKit activates it, as CallKit asks of an answer or a start.
    @objc static func prepareCallSession() {
        queue.sync { _ = setCallCategory() }
    }

    /// CallKit activated the call's session: the chosen route again (an activation rebuilds the route,
    /// dropping a speaker override), and a call waiting for it, whose engine could not start, or that
    /// started without the microphone starts (again) with it.
    @objc static func sessionActivated() {
        queue.async {
            callKitAudio = true
            RatspeakRingtone.applyRoute()
            guard let current = session, current.purpose == call, current.streamOut != none || current.streamIn != none
            else { return }
            let waited = current.waitingForCallKit
            current.cancelWaits()
            guard waited || !current.isRunning || current.lacksMicrophone else { return }
            log.notice("audio_restarted code=callkit")
            current.freshMicrophoneTries()
            _ = current.isRunning ? current.restart() : current.start()
        }
    }

    @objc static func sessionDeactivated() {
        queue.async { callKitAudio = false }
    }

    // MARK: On the queue

    private enum Readiness { case ready, awaitingCallKit, failed }

    private static func openStreams(purpose: Int, streamIn: Int32, streamOut: Int32) -> Bool {
        observeSession()
        if let current = session, !(purpose == call && current.purpose == call) { end(current) }
        let wanted: Bool
        switch purpose {
        case call: wanted = true
        case memoRecord: wanted = streamIn != none
        case memoPlay: wanted = streamOut != none
        default: wanted = false
        }
        guard wanted else { return false }
        let next = session ?? Session(purpose: purpose)
        next.stop()
        next.cancelWaits()
        reportStats(next, closed: true)
        next.streamIn = streamIn
        next.streamOut = streamOut
        next.resetCounts()
        next.freshMicrophoneTries()
        session = next
        if purpose == call { watchStats() }
        let started: Bool
        switch prepare(for: purpose) {
        case .ready: started = next.start()
        case .awaitingCallKit:
            awaitCallKit(next)
            started = true
        case .failed: started = false
        }
        // A call waits muted for the host to close it.
        if !started && purpose != call { end(next) }
        return started
    }

    @discardableResult
    private static func setCallCategory() -> Bool {
        do {
            // Bluetooth headsets (HFP) as well as the earpiece and speaker.
            try AVAudioSession.sharedInstance().setCategory(
                .playAndRecord, mode: .voiceChat, options: RatspeakRingtone.bluetooth
            )
            return true
        } catch {
            log.error("category_failed code=\((error as NSError).code, privacy: .public)")
            return false
        }
    }

    /// The session for `purpose`, activated here unless CallKit holds the call: then CallKit
    /// activates it (`sessionActivated`), and a call opened before that waits for it.
    private static func prepare(for purpose: Int, activateUnderCallKit: Bool = false) -> Readiness {
        let audio = AVAudioSession.sharedInstance()
        do {
            if purpose == memoPlay {
                // A voice message is ordinary media: the chosen speaker or headset, past the silent switch.
                try audio.setCategory(.playback, mode: .default)
            } else {
                try audio.setCategory(.playAndRecord, mode: .voiceChat, options: RatspeakRingtone.bluetooth)
            }
            try? audio.setPreferredSampleRate(sampleRate)
            if purpose == call && callKitCall && !activateUnderCallKit {
                guard callKitAudio else { return .awaitingCallKit }
            } else {
                try audio.setActive(true)
                activatedHere = true
            }
            // A call keeps the speaker or earpiece the page chose.
            if purpose == call { RatspeakRingtone.applyRoute() }
            return .ready
        } catch {
            log.error("activate_failed code=\((error as NSError).code, privacy: .public)")
            return .failed
        }
    }

    /// A call CallKit holds waits for its activation, and starts here if none comes.
    private static func awaitCallKit(_ current: Session) {
        current.waitingForCallKit = true
        let wait = DispatchWorkItem { [weak current] in
            guard let current, session === current, current.waitingForCallKit else { return }
            log.warning("callkit_activation_missing")
            startWithoutCallKit(current)
        }
        current.callKitTimer = wait
        queue.asyncAfter(deadline: .now() + callKitWait, execute: wait)
    }

    private static func startWithoutCallKit(_ current: Session) {
        current.cancelWaits()
        guard prepare(for: call, activateUnderCallKit: true) == .ready else { return }
        _ = current.start()
    }

    private static func end(_ current: Session) {
        current.stop()
        current.cancelWaits()
        reportStats(current, closed: true)
        if session === current {
            session = nil
            statsTimer?.cancel()
            statsTimer = nil
        }
        // The next call starts on the earpiece, whatever this one ended on.
        if current.purpose == call { DispatchQueue.main.async { RatspeakRingtone.callEnded() } }
        // Under CallKit the session is CallKit's to deactivate.
        guard activatedHere else { return }
        activatedHere = false
        do {
            try AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        } catch {
            log.notice("deactivate_failed code=\((error as NSError).code, privacy: .public)")
        }
    }

    /// A call's counts to the shell (`ratspeak_audio_stats`), which logs them and tells the host:
    /// frames handed to the player (`scheduled`) apart from those the hardware played (`played`),
    /// with the output in use and its volume, since a route can play at a volume no one hears.
    fileprivate static func reportStats(_ current: Session, closed: Bool) {
        guard current.purpose == call, current.streamIn != none || current.streamOut != none else { return }
        let counts = current.counts()
        let audio = AVAudioSession.sharedInstance()
        let output = outputKind(audio.currentRoute.outputs.first?.portType)
        output.withCString { output in
            ratspeak_audio_stats(
                current.streamIn, current.streamOut, counts.played, counts.underruns, counts.dropped,
                counts.restarts, closed, counts.scheduled, output, Int32(RatspeakRingtone.volume(audio))
            )
        }
    }

    /// The output for a log: its kind, never its name.
    private static func outputKind(_ port: AVAudioSession.Port?) -> String {
        switch port {
        case .builtInSpeaker?: return "speaker"
        case .builtInReceiver?: return "receiver"
        case .bluetoothHFP?, .bluetoothLE?, .bluetoothA2DP?: return "bluetooth"
        case .headphones?, .headsetMic?: return "headphones"
        case .carAudio?: return "car"
        case .usbAudio?: return "usb"
        case nil: return "none"
        default: return "other"
        }
    }

    private static func watchStats() {
        guard statsTimer == nil else { return }
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + statsEvery, repeating: statsEvery)
        timer.setEventHandler {
            if let current = session { reportStats(current, closed: false) }
        }
        timer.resume()
        statsTimer = timer
    }

    /// A call answered from CallKit or an alert never passed the page's microphone request: ask
    /// here, and record once allowed. Until then the call goes on without the microphone.
    fileprivate static func askForCallMicrophone() {
        guard AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined else { return }
        AVCaptureDevice.requestAccess(for: .audio) { granted in
            queue.async {
                guard let current = session, current.purpose == call, current.lacksMicrophone else { return }
                guard granted else { return tell(current, microphone: false) }
                log.notice("audio_restarted code=permission")
                current.freshMicrophoneTries()
                _ = current.isRunning ? current.restart() : current.start()
            }
        }
    }

    /// A call's engine started, with or without its microphone: without, it tries again, and the
    /// call screen hears once the microphone is really not there (denied, or tries failed).
    fileprivate static func callStarted(_ current: Session) {
        guard current.purpose == call, current.streamIn != none else { return }
        guard current.lacksMicrophone else {
            current.cancelMicrophoneRetry()
            confirmMicrophone(current)
            return tell(current, microphone: true)
        }
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .notDetermined: return askForCallMicrophone()
        case .authorized: break
        default: return tell(current, microphone: false)
        }
        guard current.microphoneTimer == nil else { return }
        let tries = current.microphoneTries
        if tries >= triesBeforeTelling { tell(current, microphone: false) }
        guard tries < microphoneRetries.count else { return }
        current.microphoneTries += 1
        retryMicrophone(current, after: microphoneRetries[tries], code: "retry")
    }

    /// Tries start over only once the microphone has delivered for a while: an engine that records
    /// and then stops itself (a route or format change) does not reset them, so no restart loops.
    private static func confirmMicrophone(_ current: Session) {
        queue.asyncAfter(deadline: .now() + microphoneSettles) { [weak current] in
            guard let current, session === current, current.microphoneDelivering(within: microphoneSettles)
            else { return }
            current.freshMicrophoneTries()
        }
    }

    /// A device came or went, so the input may be there now: a call lacking its microphone tries
    /// again soon, with its tries started over.
    fileprivate static func microphoneMayBeBack(code: String) {
        guard let current = session, current.purpose == call, current.lacksMicrophone,
              !current.waitingForCallKit, current.isRunning
        else { return }
        current.freshMicrophoneTries()
        current.cancelMicrophoneRetry()
        retryMicrophone(current, after: 0.2, code: code)
    }

    private static func retryMicrophone(_ current: Session, after delay: Double, code: String) {
        let work = DispatchWorkItem { [weak current] in
            guard let current, session === current else { return }
            current.microphoneTimer = nil
            guard current.lacksMicrophone, !current.waitingForCallKit else { return }
            log.notice("audio_restarted code=\(code, privacy: .public)")
            _ = current.isRunning ? current.restart() : current.start()
        }
        current.microphoneTimer = work
        queue.asyncAfter(deadline: .now() + delay, execute: work)
    }

    private static func tell(_ current: Session, microphone: Bool) {
        guard current.toldMicrophone != microphone else { return }
        current.toldMicrophone = microphone
        log.notice("call_microphone available=\(microphone, privacy: .public)")
        ratspeak_audio_call_microphone(microphone)
    }

    /// iOS took a memo's audio, or its microphone failed: stop it and tell the host. A call carries on.
    fileprivate static func interrupt(_ current: Session, code: String) {
        guard current.purpose != call, session === current else { return }
        let stream = current.purpose == memoPlay ? current.streamOut : current.streamIn
        log.notice("audio_interrupted code=\(code, privacy: .public)")
        end(current)
        ratspeak_audio_interrupted(stream)
    }

    /// From the tap's thread.
    fileprivate static func captureFailed(_ stream: Int32) {
        queue.async {
            guard let current = session, current.names(stream) else { return }
            interrupt(current, code: "read")
        }
    }

    /// The engine stopped itself for a new route or format: the same streams again on what iOS has now.
    /// A burst of them waits a moment first, so a route that keeps changing cannot cut a call into clips.
    fileprivate static func configurationChanged(_ engine: AVAudioEngine) {
        guard let current = session, current.runs(engine) else { return }
        let wait = current.restartWait(now: DispatchTime.now().uptimeNanoseconds)
        guard wait > 0 else {
            log.notice("audio_restarted code=configuration")
            if !current.restart() { interrupt(current, code: "configuration") }
            return
        }
        log.notice("audio_restart_deferred code=configuration")
        current.stop()
        queue.asyncAfter(deadline: .now() + wait) { [weak current] in
            guard let current, session === current, !current.isRunning, !current.waitingForCallKit else { return }
            log.notice("audio_restarted code=configuration_deferred")
            current.noteRestart()
            if !current.start() { interrupt(current, code: "configuration") }
        }
    }

    /// An interruption ended: a call activated here takes the session back and runs again
    /// (under CallKit, CallKit's activation does).
    private static func interruptionEnded() {
        guard let current = session, current.purpose == call, !callKitCall, !current.waitingForCallKit else { return }
        guard !current.isRunning || current.lacksMicrophone else { return }
        guard prepare(for: call) == .ready else { return }
        log.notice("audio_restarted code=interruption_ended")
        current.freshMicrophoneTries()
        _ = current.isRunning ? current.restart() : current.start()
    }

    private static func observeSession() {
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default
        let audio = AVAudioSession.sharedInstance()
        observers.append(center.addObserver(
            forName: AVAudioSession.interruptionNotification, object: audio, queue: nil
        ) { note in
            guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  let type = AVAudioSession.InterruptionType(rawValue: raw)
            else { return }
            queue.async {
                if type == .ended { return interruptionEnded() }
                if let current = session { interrupt(current, code: "interruption") }
            }
        })
        observers.append(center.addObserver(
            forName: AVAudioSession.routeChangeNotification, object: audio, queue: nil
        ) { note in
            let reason = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt)
                .flatMap(AVAudioSession.RouteChangeReason.init(rawValue:))
            queue.async {
                // A call's input may have come with a new device; not a configuration change,
                // which a failed try's own restart can cause.
                if reason == .newDeviceAvailable || reason == .oldDeviceUnavailable {
                    microphoneMayBeBack(code: "route")
                }
                // The headset or speaker in use went away; a new one only moves the route.
                guard reason == .oldDeviceUnavailable, let current = session else { return }
                interrupt(current, code: "route")
            }
        })
        observers.append(center.addObserver(
            forName: AVAudioSession.mediaServicesWereResetNotification, object: audio, queue: nil
        ) { _ in
            queue.async {
                guard let current = session else { return }
                current.freshMicrophoneTries()
                switch prepare(for: current.purpose) {
                case .ready:
                    if !current.restart() { interrupt(current, code: "media_reset") }
                case .awaitingCallKit:
                    current.stop()
                    awaitCallKit(current)
                case .failed:
                    interrupt(current, code: "media_reset")
                }
            }
        })
    }
}

/// One opening's streams and the engine that records and plays them.
private final class Session {
    let purpose: Int
    var streamIn = Device.none
    var streamOut = Device.none
    /// A call CallKit holds, opened before CallKit activated its session.
    var waitingForCallKit = false
    var callKitTimer: DispatchWorkItem?
    var microphoneTimer: DispatchWorkItem?
    var microphoneTries = 0
    /// What the call screen was last told of the microphone.
    var toldMicrophone: Bool?
    private var engine: AVAudioEngine?
    private var capture: Capture?
    private var output: Output?
    private var changes: NSObjectProtocol?
    private var watchdog: DispatchSourceTimer?
    /// Counts since the streams opened: restarts, and what earlier engines' players counted.
    private var restarts: Int64 = 0
    private var retired = Output.Counts()
    private var restartTimes: [UInt64] = []

    init(purpose: Int) {
        self.purpose = purpose
    }

    func names(_ stream: Int32) -> Bool {
        stream != Device.none && (stream == streamIn || stream == streamOut)
    }

    func runs(_ engine: AVAudioEngine) -> Bool {
        self.engine === engine
    }

    var isRunning: Bool {
        engine?.isRunning == true
    }

    /// The host opened a microphone stream that nothing records into.
    var lacksMicrophone: Bool {
        streamIn != Device.none && capture == nil
    }

    func offer(_ pcm: Data) {
        output?.offer(pcm)
    }

    func freshMicrophoneTries() {
        microphoneTries = 0
    }

    func noteRestart() {
        restarts += 1
    }

    func resetCounts() {
        restarts = 0
        retired = Output.Counts()
        restartTimes = []
    }

    func counts() -> (played: Int64, underruns: Int64, dropped: Int64, restarts: Int64, scheduled: Int64) {
        let current = output?.counts() ?? Output.Counts()
        return (
            retired.played + current.played, retired.underruns + current.underruns,
            retired.dropped + current.dropped, restarts, retired.scheduled + current.scheduled
        )
    }

    /// How long a configuration restart now waits: none unless `restartBurst` came within the window.
    func restartWait(now: UInt64) -> Double {
        restartTimes = restartTimes.filter { now - $0 < Device.restartWindow }
        restartTimes.append(now)
        return restartTimes.count > Device.restartBurst ? Device.restartBackoff : 0
    }

    func microphoneDelivering(within seconds: Double) -> Bool {
        capture?.delivering(within: seconds) == true
    }

    func cancelMicrophoneRetry() {
        microphoneTimer?.cancel()
        microphoneTimer = nil
    }

    func cancelWaits() {
        waitingForCallKit = false
        callKitTimer?.cancel()
        callKitTimer = nil
        cancelMicrophoneRetry()
    }

    /// A new engine for the streams; after `previous`, what it had not played yet plays first.
    func start(after previous: Output? = nil) -> Bool {
        let record = streamIn != Device.none
        if open(recording: record, after: previous) {
            Device.callStarted(self)
            return true
        }
        guard record && purpose == Device.call else { return false }
        // A call goes on without the microphone, as on Android, while it tries again; an engine
        // that touched a missing input does not start, so it plays from a fresh one.
        Device.log.warning("call_without_microphone")
        let playing = open(recording: false, after: previous)
        Device.callStarted(self)
        return playing
    }

    /// No voice processing, as Ratspeak 1.x records calls: enabling it on each engine rebuilds the
    /// I/O unit, which stops that engine within 60 ms (`iounit configuration changed`), so every
    /// restart stopped the next and a call played in clips with no microphone.
    private func open(recording: Bool, after previous: Output?) -> Bool {
        let engine = AVAudioEngine()
        var capture: Capture?
        if recording {
            guard let tapped = Capture(stream: streamIn, engine: engine) else { return false }
            capture = tapped
        }
        var output: Output?
        if streamOut != Device.none {
            guard let player = Output(
                stream: streamOut, engine: engine, reportPlayed: purpose == Device.memoPlay, after: previous
            ) else {
                capture?.stop()
                return false
            }
            output = player
        }
        engine.prepare()
        do {
            try engine.start()
        } catch {
            capture?.stop()
            Device.log.error("start_failed code=\((error as NSError).code, privacy: .public)")
            return false
        }
        self.engine = engine
        self.capture = capture
        self.output = output
        output?.play()
        changes = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil
        ) { [weak engine] _ in
            Device.queue.async {
                if let engine { Device.configurationChanged(engine) }
            }
        }
        // A call goes on muted, as on Android.
        if capture != nil && purpose == Device.memoRecord { watch() }
        return true
    }

    func restart() -> Bool {
        let previous = output
        stop()
        restarts += 1
        return start(after: previous)
    }

    func stop() {
        watchdog?.cancel()
        watchdog = nil
        if let changes { NotificationCenter.default.removeObserver(changes) }
        changes = nil
        capture?.stop()
        output?.stop()
        if let output { retired.add(output.counts()) }
        engine?.stop()
        capture = nil
        output = nil
        engine = nil
    }

    /// A microphone that stops delivering has failed, as a failed read does on Android.
    private func watch() {
        let timer = DispatchSource.makeTimerSource(queue: Device.queue)
        timer.schedule(deadline: .now() + 1, repeating: 1)
        timer.setEventHandler { [weak self] in
            guard let self, let capture = self.capture, capture.stalled() else { return }
            Device.log.warning("capture_failed code=stalled")
            Device.interrupt(self, code: "stalled")
        }
        timer.resume()
        watchdog = timer
    }
}

/// The microphone, tapped on AVFoundation's thread and converted to the host's format there.
private final class Capture {
    let stream: Int32
    private let input: AVAudioInputNode
    private let converter: AVAudioConverter
    private let target: AVAudioFormat
    private let lock = NSLock()
    private var running = true
    private let started = DispatchTime.now().uptimeNanoseconds
    private var heard = DispatchTime.now().uptimeNanoseconds
    private var buffers = 0

    init?(stream: Int32, engine: AVAudioEngine) {
        guard AVCaptureDevice.authorizationStatus(for: .audio) == .authorized else {
            Device.log.warning("capture_failed code=permission")
            return nil
        }
        let input = engine.inputNode
        let source = input.outputFormat(forBus: 0)
        guard source.sampleRate > 0, source.channelCount > 0,
              let target = AVAudioFormat(
                  commonFormat: .pcmFormatInt16, sampleRate: Device.sampleRate, channels: 1, interleaved: true
              ),
              let converter = AVAudioConverter(from: source, to: target)
        else {
            Device.log.warning("capture_failed code=format")
            return nil
        }
        converter.downmix = true
        self.stream = stream
        self.input = input
        self.target = target
        self.converter = converter
        input.installTap(onBus: 0, bufferSize: AVAudioFrameCount(source.sampleRate / 10), format: source) {
            [weak self] buffer, _ in
            self?.tapped(buffer)
        }
    }

    func stop() {
        lock.lock()
        running = false
        lock.unlock()
        input.removeTap(onBus: 0)
    }

    func stalled() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return running && DispatchTime.now().uptimeNanoseconds - heard > Device.stallNanoseconds
    }

    /// Recording now, and for at least `seconds` since it started.
    func delivering(within seconds: Double) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        let now = DispatchTime.now().uptimeNanoseconds
        let span = UInt64(seconds * 1_000_000_000)
        return running && buffers > 1 && now - heard < span && now - started >= span
    }

    private func tapped(_ buffer: AVAudioPCMBuffer) {
        lock.lock()
        let live = running
        if live {
            heard = DispatchTime.now().uptimeNanoseconds
            buffers += 1
        }
        lock.unlock()
        guard live, buffer.frameLength > 0 else { return }
        let ratio = target.sampleRate / buffer.format.sampleRate
        let capacity = AVAudioFrameCount((Double(buffer.frameLength) * ratio).rounded(.up)) + 64
        guard let converted = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return failed() }
        var given = false
        var error: NSError?
        let status = converter.convert(to: converted, error: &error) { _, inputStatus in
            if given {
                inputStatus.pointee = .noDataNow
                return nil
            }
            given = true
            inputStatus.pointee = .haveData
            return buffer
        }
        guard status != .error, let samples = converted.int16ChannelData?[0] else { return failed() }
        let length = Int(converted.frameLength) * MemoryLayout<Int16>.size
        guard length > 0 else { return }
        samples.withMemoryRebound(to: UInt8.self, capacity: length) { bytes in
            ratspeak_audio_captured(stream, bytes, length)
        }
    }

    private func failed() {
        lock.lock()
        let live = running
        running = false
        lock.unlock()
        guard live else { return }
        Device.log.warning("capture_failed code=read")
        Device.captureFailed(stream)
    }
}

/// `stream_out` through a player node, a frame at a time. A memo reports what iOS has played out
/// (`audio_played`, cumulative since its open), which paces the host and ends the memo. A call holds
/// its frames until `callPrebufferFrames` are in hand, at its start and whenever it ran dry, and counts
/// what it played, ran dry and dropped.
private final class Output {
    struct Counts {
        var played: Int64 = 0
        var underruns: Int64 = 0
        var dropped: Int64 = 0
        /// Frames handed to the player; `played` counts those the hardware played out.
        var scheduled: Int64 = 0

        mutating func add(_ other: Counts) {
            played += other.played
            underruns += other.underruns
            dropped += other.dropped
            scheduled += other.scheduled
        }
    }

    let stream: Int32
    private let player = AVAudioPlayerNode()
    private weak var engine: AVAudioEngine?
    private let format: AVAudioFormat
    private let reportPlayed: Bool
    private let capacity: Int
    private let lock = NSLock()
    private var running = true
    /// Frames scheduled and not yet played, oldest first.
    private var unplayed: [Data] = []
    /// A call's frames waiting for its prebuffer.
    private var held: [(Data, AVAudioPCMBuffer)] = []
    private var primed = false
    private var carried: [Data] = []
    private var playedSamples: Int64 = 0
    private var underruns: Int64 = 0
    private var dropped: Int64 = 0
    private var scheduled: Int64 = 0

    init?(stream: Int32, engine: AVAudioEngine, reportPlayed: Bool, after previous: Output?) {
        guard let format = AVAudioFormat(standardFormatWithSampleRate: Device.sampleRate, channels: 1) else {
            Device.log.warning("playback_failed code=format")
            return nil
        }
        self.stream = stream
        self.engine = engine
        self.format = format
        self.reportPlayed = reportPlayed
        capacity = reportPlayed ? Device.memoQueueFrames : Device.callQueueFrames
        if let previous, previous.stream == stream {
            (playedSamples, carried) = previous.remaining()
            // Counted by the session already.
            if !reportPlayed { playedSamples = 0 }
        }
        engine.attach(player)
        engine.connect(player, to: engine.mainMixerNode, format: format)
    }

    func play() {
        player.play()
        let carried = self.carried
        self.carried = []
        carried.forEach(offer)
    }

    func stop() {
        lock.lock()
        running = false
        lock.unlock()
        player.stop()
    }

    func remaining() -> (Int64, [Data]) {
        lock.lock()
        defer { lock.unlock() }
        return (playedSamples, unplayed + held.map { $0.0 })
    }

    func counts() -> Counts {
        lock.lock()
        defer { lock.unlock() }
        return Counts(
            played: playedSamples / Int64(Device.frameSamples), underruns: underruns, dropped: dropped,
            scheduled: scheduled
        )
    }

    func offer(_ pcm: Data) {
        let samples = pcm.count / MemoryLayout<Int16>.size
        guard samples > 0,
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples)),
              let channel = buffer.floatChannelData?[0]
        else { return }
        pcm.withUnsafeBytes { bytes in
            for index in 0..<samples {
                let sample = Int16(bitPattern: UInt16(bytes[2 * index]) | UInt16(bytes[2 * index + 1]) << 8)
                channel[index] = Float(sample) / 32_768
            }
        }
        buffer.frameLength = AVAudioFrameCount(samples)
        lock.lock()
        guard running else {
            lock.unlock()
            return
        }
        guard unplayed.count + held.count < capacity else {
            dropped += 1
            lock.unlock()
            return
        }
        var ready: [(Data, AVAudioPCMBuffer)] = [(pcm, buffer)]
        if !reportPlayed && !primed {
            held.append((pcm, buffer))
            guard held.count >= Device.callPrebufferFrames else {
                lock.unlock()
                return
            }
            primed = true
            ready = held
            held = []
        }
        unplayed.append(contentsOf: ready.map { $0.0 })
        scheduled += Int64(ready.count)
        lock.unlock()
        for (data, buffer) in ready {
            let count = data.count / MemoryLayout<Int16>.size
            player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
                self?.playedBack(count)
            }
        }
    }

    /// On AVFoundation's thread. A stopping engine also completes what it never played.
    private func playedBack(_ samples: Int) {
        lock.lock()
        guard running, engine?.isRunning == true else {
            lock.unlock()
            return
        }
        if !unplayed.isEmpty { unplayed.removeFirst() }
        playedSamples += Int64(samples)
        // A call that ran dry waits for its prebuffer again.
        if !reportPlayed && unplayed.isEmpty {
            underruns += 1
            primed = false
        }
        let frames = playedSamples / Int64(Device.frameSamples)
        lock.unlock()
        if reportPlayed { ratspeak_audio_played(stream, frames) }
    }
}
