import AVFoundation
import Foundation
import UIKit
import os

/// Call tones and the call's route, as `RatspeakRingtone.kt` holds them on Android: the page asks
/// through the shell's own `voice_ringtone_*` and `voice_call_audio_route` (`ios_calls.rs`), on the
/// main thread. The tones are Ratspeak's own, synthesized as Android and the page make them. While
/// CallKit rings for a call behind or locked, the incoming tone stays quiet: the system rings; it yields
/// to CallKit's ring when Ratspeak goes to the background and comes back with the call. The call's route
/// has one owner, `role` here: the page's Speaker and Audio sheet, CallKit's own speaker button and a new
/// headset all change it, and every change is pushed to the page with the outputs and the volume
/// (`ratspeak_audio_route_changed`), which shows only what this says. It is applied only where the
/// session differs from it: iOS drops a speaker override whenever the route is rebuilt, so it is set again
/// then, and a choice already in place is never set twice (setting CallKit's own speaker pick again made
/// CallKit show the earpiece). `writeAlertSound:` renders the incoming tone, under 30 s and played once,
/// for the alert Ratspeak Core posts.
@objc(RatspeakRingtone)
final class RatspeakRingtone: NSObject {
    private struct Note {
        let start: Double
        let hz: Double
        let duration: Double
        let gain: Double
    }

    private struct Tone {
        let loop: Double
        let notes: [Note]
        let partials: [Double]
        let volume: Double
        let glideCents: Double
        let attack: Double
        let release: Double
        let repeats: Bool
    }

    private static let e5 = 659.255114
    private static let g5 = 783.990872
    private static let b5 = 987.766603
    private static let incoming = Tone(
        loop: 3200,
        notes: [
            Note(start: 0, hz: e5, duration: 112, gain: 1.00), Note(start: 150, hz: g5, duration: 112, gain: 1.00),
            Note(start: 300, hz: b5, duration: 168, gain: 1.00), Note(start: 780, hz: b5, duration: 84, gain: 0.88),
            Note(start: 920, hz: g5, duration: 112, gain: 0.92), Note(start: 1070, hz: e5, duration: 176, gain: 0.96),
        ],
        partials: [0.74, 0.18, 0.08], volume: 0.36, glideCents: 7, attack: 6, release: 52, repeats: true
    )
    private static let outgoing = Tone(
        loop: 3200,
        notes: [
            Note(start: 0, hz: g5, duration: 118, gain: 0.82), Note(start: 180, hz: e5, duration: 190, gain: 0.88),
            Note(start: 1560, hz: g5, duration: 96, gain: 0.68), Note(start: 1710, hz: e5, duration: 160, gain: 0.72),
        ],
        partials: [0.80, 0.15, 0.05], volume: 0.18, glideCents: -4, attack: 9, release: 64, repeats: true
    )
    private static let timeout = Tone(
        loop: 520,
        notes: [
            Note(start: 0, hz: b5, duration: 88, gain: 0.82), Note(start: 112, hz: g5, duration: 104, gain: 0.74),
            Note(start: 238, hz: e5, duration: 168, gain: 0.68),
        ],
        partials: [0.80, 0.15, 0.05], volume: 0.20, glideCents: -6, attack: 7, release: 58, repeats: false
    )
    private static let sampleRate = 44_100.0
    /// The alert's tone: nine rings, 28.8 s, under iOS's 30 s for a notification sound.
    static let alertRings = 9
    private static let alertRate = 22_050.0
    private static let log = Logger(subsystem: "org.ratspeak", category: "audio")

    // The engine only on the main thread; the route is also applied from the device's queue, so the
    // role is read and written under its lock.
    nonisolated(unsafe) private static var engine: AVAudioEngine?
    private static let roleLock = NSLock()
    nonisolated(unsafe) private static var chosenRole = "earpiece"
    private static var role: String {
        get { roleLock.lock(); defer { roleLock.unlock() }; return chosenRole }
        set { roleLock.lock(); defer { roleLock.unlock() }; chosenRole = newValue }
    }
    nonisolated(unsafe) private static var routeObserver: NSObjectProtocol?
    nonisolated(unsafe) private static var volumeObserver: NSKeyValueObservation?
    /// The tone playing, and an incoming one stopped for CallKit's ring, to start again with the call.
    nonisolated(unsafe) private static var playing: String?
    nonisolated(unsafe) private static var yielded = false

    @objc(play:)
    static func play(_ mode: String) -> Bool {
        stop()
        let tone: Tone
        switch mode {
        case "incoming":
            // Behind or locked, CallKit's own ring is the one heard; in front CallKit draws and rings
            // nothing, so this one is.
            if RatspeakCallKit.isRinging && UIApplication.shared.applicationState != .active { return true }
            tone = incoming
        case "timeout": tone = timeout
        default: tone = outgoing
        }
        let audio = AVAudioSession.sharedInstance()
        do {
            if mode == "incoming" {
                // A ringer: quiet with the silent switch, as the phone's own.
                try audio.setCategory(.soloAmbient, mode: .default)
            } else {
                try audio.setCategory(.playAndRecord, mode: .voiceChat, options: bluetooth)
                applyRoute()
            }
            try audio.setActive(true)
        } catch {
            log.notice("ringtone_session_failed code=\((error as NSError).code, privacy: .public)")
            return false
        }
        guard let format = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 1),
              let buffer = render(tone, rate: sampleRate, rings: 1, peak: nil, format: format)
        else { return false }
        let engine = AVAudioEngine()
        let player = AVAudioPlayerNode()
        engine.attach(player)
        engine.connect(player, to: engine.mainMixerNode, format: format)
        do {
            try engine.start()
        } catch {
            log.notice("ringtone_start_failed code=\((error as NSError).code, privacy: .public)")
            return false
        }
        player.scheduleBuffer(buffer, at: nil, options: tone.repeats ? .loops : [])
        player.play()
        self.engine = engine
        playing = mode
        return true
    }

    @objc static func stop() {
        yielded = false
        halt()
    }

    private static func halt() {
        playing = nil
        guard let engine else { return }
        engine.stop()
        self.engine = nil
        if AVAudioSession.sharedInstance().category == .soloAmbient {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
    }

    /// CallKit rings the call now (Ratspeak went to the background): the incoming tone stops.
    static func yieldIncoming() {
        guard playing == "incoming" else { return }
        halt()
        yielded = true
    }

    /// The call is the page's to ring again: its tone plays, unless the page stopped it meanwhile.
    static func resumeIncoming() {
        guard yielded else { return }
        yielded = false
        _ = play("incoming")
    }

    /// `action` is prime, start or stop; `role` earpiece (a headset or Bluetooth wins when one is
    /// connected, as iOS routes a call), speaker, receiver (the iPhone's own earpiece over a headset),
    /// or the id of one of `outputs`.
    @objc(route:role:)
    static func route(_ action: String, role: String) -> Bool {
        self.role = action == "stop" ? "earpiece" : role
        observeRoutes()
        if action != "stop" { log.notice("route_chosen role=\(kind(of: self.role), privacy: .public)") }
        applyRoute()
        tellPage()
        return true
    }

    /// A call's streams closed: the next one starts on the earpiece. On the main thread.
    static func callEnded() {
        role = "earpiece"
    }

    /// HFP, by its raw value: the option was renamed in iOS 26.
    static let bluetooth = AVAudioSession.CategoryOptions(rawValue: 0x4)

    /// The chosen route, where the session is not on it already: after the call's session is set up, a
    /// choice, or a rebuild. A call's output follows its input (voice chat), so a device is chosen by its
    /// microphone, and the iPhone by its own.
    @objc static func applyRoute() {
        let audio = AVAudioSession.sharedInstance()
        guard audio.category == .playAndRecord else { return }
        let role = self.role
        let speaker = role == "speaker"
        let onSpeaker = audio.currentRoute.outputs.contains { $0.portType == .builtInSpeaker }
        let input: AVAudioSessionPortDescription?
        switch role {
        case "speaker", "earpiece": input = nil
        case "receiver": input = audio.availableInputs?.first { $0.portType == .builtInMic }
        default: input = audio.availableInputs?.first { $0.uid == role }
        }
        let moveOutput = speaker != onSpeaker
        let moveInput = !speaker && audio.preferredInput?.uid != input?.uid
        guard moveOutput || moveInput else { return }
        log.notice("route_applied role=\(kind(of: role), privacy: .public)")
        do {
            if moveOutput { try audio.overrideOutputAudioPort(speaker ? .speaker : .none) }
            if moveInput { try audio.setPreferredInput(input) }
        } catch {
            log.notice("route_failed code=\((error as NSError).code, privacy: .public)")
        }
    }

    /// The call's outputs for the page's Audio sheet, as JSON: `outputs` (`id`, `kind`, `name`) and
    /// `current`. The iPhone's earpiece and speaker, then each headset, Bluetooth device, or car the
    /// session offers a call (by its microphone), and headphones in use without one.
    @objc static func outputs() -> String {
        observeRoutes()
        let audio = AVAudioSession.sharedInstance()
        var list: [[String: String]] = []
        if UIDevice.current.userInterfaceIdiom == .phone {
            list.append(["id": "receiver", "kind": "receiver", "name": UIDevice.current.model])
        }
        list.append(["id": "speaker", "kind": "speaker", "name": "Speaker"])
        for port in audio.availableInputs ?? [] where port.portType != .builtInMic {
            list.append(["id": port.uid, "kind": kind(port.portType), "name": name(port)])
        }
        var current: String?
        if let output = audio.currentRoute.outputs.first {
            switch output.portType {
            case .builtInSpeaker: current = "speaker"
            case .builtInReceiver: current = "receiver"
            default:
                if let input = audio.currentRoute.inputs.first, list.contains(where: { $0["id"] == input.uid }) {
                    current = input.uid
                } else {
                    list.append(["id": output.uid, "kind": kind(output.portType), "name": name(output)])
                    current = output.uid
                }
            }
        }
        var answer: [String: Any] = ["outputs": list, "role": role, "volume": volume(audio)]
        if let current { answer["current"] = current }
        guard let data = try? JSONSerialization.data(withJSONObject: answer),
              let json = String(data: data, encoding: .utf8)
        else { return "{}" }
        return json
    }

    private static func kind(_ type: AVAudioSession.Port) -> String {
        switch type {
        case .bluetoothHFP, .bluetoothLE, .bluetoothA2DP: return "bluetooth"
        case .headsetMic, .headphones: return "headphones"
        case .carAudio: return "car"
        case .usbAudio: return "usb"
        default: return "other"
        }
    }

    /// A wired headset's microphone and its headphones are one thing to choose, as iOS names it.
    private static func name(_ port: AVAudioSessionPortDescription) -> String {
        port.portType == .headsetMic || port.portType == .headphones ? "Headphones" : port.portName
    }

    /// A role for the log: never a device's id.
    private static func kind(of role: String) -> String {
        ["earpiece", "speaker", "receiver"].contains(role) ? role : "device"
    }

    /// The output's volume in hundredths (iOS steps it by 1/16, and keeps one per route).
    static func volume(_ audio: AVAudioSession) -> Int {
        Int((Double(audio.outputVolume) * 100).rounded())
    }

    /// The page hears the route, the outputs and the volume whenever any of them moves.
    private static func tellPage() {
        outputs().withCString { ratspeak_audio_route_changed($0) }
    }

    /// The route and the output's volume are followed and told to the page as they move.
    private static func observeRoutes() {
        guard routeObserver == nil else { return }
        routeObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main
        ) { note in
            let reason = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt)
                .flatMap(AVAudioSession.RouteChangeReason.init(rawValue:))
            follow(reason)
            tellPage()
        }
        volumeObserver = AVAudioSession.sharedInstance().observe(\.outputVolume) { _, _ in
            DispatchQueue.main.async { tellPage() }
        }
    }

    /// The call's route after a change (Signal and Telegram set their output again on every route
    /// change): an override is the person's choice wherever they made it (here, or CallKit's own
    /// speaker button), and the newest choice wins, so it is never set back; a new headset takes the
    /// call as iOS routes it, a device that went hands it back, and anything else that rebuilt the route
    /// (a category or configuration change, an engine restart, CallKit's activation) loses the speaker
    /// override, so it is set again. A speaker that comes some other way is taken as the choice too.
    static func follow(_ reason: AVAudioSession.RouteChangeReason?) {
        let audio = AVAudioSession.sharedInstance()
        guard audio.category == .playAndRecord else { return }
        let speaker = audio.currentRoute.outputs.contains { $0.portType == .builtInSpeaker }
        switch reason {
        case .override:
            if speaker { role = "speaker" } else if role == "speaker" { role = "earpiece" }
        case .newDeviceAvailable:
            role = "earpiece"
        case .oldDeviceUnavailable:
            if !["earpiece", "speaker", "receiver"].contains(role) { role = "earpiece" }
        default:
            if speaker { role = "speaker" } else if role == "speaker" { applyRoute() }
        }
        log.notice("route_followed reason=\(reason?.rawValue ?? 0, privacy: .public) role=\(kind(of: role), privacy: .public) volume=\(volume(audio), privacy: .public)")
    }

    /// The incoming tone as a CAF for the alert, written beside and renamed into place.
    @objc(writeAlertSound:)
    static func writeAlertSound(_ path: String) -> Bool {
        let url = URL(fileURLWithPath: path)
        let partial = url.deletingLastPathComponent().appendingPathComponent(".writing-" + url.lastPathComponent)
        guard let format = AVAudioFormat(standardFormatWithSampleRate: alertRate, channels: 1),
              let buffer = render(incoming, rate: alertRate, rings: alertRings, peak: 0.9, format: format)
        else { return false }
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: alertRate,
            AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 16,
            AVLinearPCMIsFloatKey: false,
            AVLinearPCMIsBigEndianKey: false,
        ]
        do {
            try? FileManager.default.removeItem(at: partial)
            do {
                let file = try AVAudioFile(forWriting: partial, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: false)
                try file.write(from: buffer)
            }
            try? FileManager.default.removeItem(at: url)
            try FileManager.default.moveItem(at: partial, to: url)
            return true
        } catch {
            log.notice("alert_sound_failed code=\((error as NSError).code, privacy: .public)")
            try? FileManager.default.removeItem(at: partial)
            return false
        }
    }

    /// `rings` loops of `tone`, mixed as `RatspeakRingtone.kt` mixes them; `peak` scales the
    /// loudest sample to it.
    private static func render(_ tone: Tone, rate: Double, rings: Int, peak: Double?, format: AVAudioFormat) -> AVAudioPCMBuffer? {
        let loopSamples = max(1, Int(rate * tone.loop / 1000))
        var samples = [Double](repeating: 0, count: loopSamples)
        for note in tone.notes { mix(note, tone: tone, rate: rate, into: &samples) }
        if let peak, let loudest = samples.map(abs).max(), loudest > 0 {
            samples = samples.map { $0 * peak / loudest }
        }
        let total = loopSamples * rings
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(total)),
              let channel = buffer.floatChannelData?[0]
        else { return nil }
        for ring in 0..<rings {
            for (index, sample) in samples.enumerated() { channel[ring * loopSamples + index] = Float(sample) }
        }
        buffer.frameLength = AVAudioFrameCount(total)
        return buffer
    }

    private static func raisedCosine(_ progress: Double) -> Double {
        0.5 - 0.5 * cos(Double.pi * min(1, max(0, progress)))
    }

    private static func mix(_ note: Note, tone: Tone, rate: Double, into output: inout [Double]) {
        let count = Int(rate * note.duration / 1000)
        let start = Int(rate * note.start / 1000)
        let attack = max(1, tone.attack)
        let release = max(1, tone.release)
        var phase = 0.0
        for i in 0..<count {
            let index = start + i
            guard index < output.count else { break }
            let progress = count > 1 ? Double(i) / Double(count - 1) : 0
            let elapsed = Double(i) * 1000 / rate
            let remaining = Double(count - i - 1) * 1000 / rate
            let hz = note.hz * pow(2, tone.glideCents * progress / 1200)
            phase += 2 * Double.pi * hz / rate
            var envelope = raisedCosine(elapsed / attack)
            if remaining < release { envelope *= raisedCosine(remaining / release) }
            let sound = tone.partials[0] * sin(phase)
                + tone.partials[1] * sin(phase * 2 + 0.35 * Double.pi)
                + tone.partials[2] * sin(phase * 1.5 + 0.10 * Double.pi)
            let sample = min(1, max(-1, sound * envelope * tone.volume * note.gain))
            output[index] = min(1, max(-1, output[index] + sample))
        }
    }
}
