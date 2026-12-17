import AVFoundation
import CallKit
import Foundation
import UIKit
import os

/// Calls on the system's call screen, with no PushKit.
/// One ringer and one screen: CallKit shows its incoming banner even over the app that
/// reports it (iOS 26), so a call that rings while Ratspeak is in front is held here and rung by the page
/// alone. It is reported to CallKit only if Ratspeak goes to the background while it still rings, and
/// taken back when Ratspeak returns. Answered in front, it becomes CallKit's as a started call
/// (`CXStartCallAction`, then connected), which shows no incoming UI and still gives the call its audio
/// session, the lock screen and the Dynamic Island. A call that arrives with Ratspeak behind or locked
/// rings on CallKit at once. `ios_calls.rs` calls these class methods by name as the host's call events,
/// or an alert's link, arrive. The screen's own Answer, End and Mute go back through
/// `ratspeak_call_action`, and who rings each call through `ratspeak_call_ring`
/// (`bindings/ratspeak_audio.h`). Actions Ratspeak asks for after the host already acted are fulfilled
/// without a callback. A call on the phone that is not Ratspeak's makes the line busy
/// (`ratspeak_other_call`).
@objc(RatspeakCallKit)
final class RatspeakCallKit: NSObject, CXProviderDelegate, CXCallObserverDelegate {
    // The actions `ios_calls::Action::from_code` reads.
    static let answer: Int32 = 0
    static let end: Int32 = 1
    static let mute: Int32 = 2
    // Who rings a call, as `ratspeak_call_ring` reads it.
    static let ringsHere: Int32 = 0
    static let unavailable: Int32 = 1
    static let filtered: Int32 = 2
    static let refused: Int32 = 3
    /// The alert's tone, in the app's bundle (`ratspeak_iOS/ratspeak-ring.caf`).
    static let ringtone = "ratspeak-ring.caf"
    /// Ratspeak's mark: a 40 pt template, 120 px, alpha only, on the in-call screen's button.
    static let icon = "CallKitIcon"
    /// How long Ratspeak stays in front before it takes a call back from CallKit's ring, so an answer
    /// from CallKit's banner, which brings Ratspeak forward, lands first.
    static let reclaimDelay: TimeInterval = 0.3
    /// Ringing calls the page rings while Ratspeak is not in the background, by call, with the
    /// caller's name; CallKit has not heard of them. Only on the main thread.
    nonisolated(unsafe) private static var held: [String: String] = [:]
    nonisolated(unsafe) private static var appObservers: [NSObjectProtocol] = []

    fileprivate static let log = Logger(subsystem: "org.ratspeak", category: "calls")
    private static let queue = DispatchQueue(label: "org.ratspeak.callkit")
    private static let shared: RatspeakCallKit? = available ? RatspeakCallKit() : nil

    private let provider: CXProvider
    private let controller = CXCallController(queue: RatspeakCallKit.queue)
    // Only on `queue`.
    private var calls: [String: UUID] = [:]
    private var outgoing: Set<String> = []
    private var ringing: Set<String> = []
    private var own: Set<UUID> = []
    /// Calls CallKit took: their audio session is CallKit's to activate.
    private var accepted: Set<UUID> = []
    /// What CallKit shows for each call, so one taken back can be reported again.
    private var names: [String: String] = [:]
    /// Calls answered in front, started here as CallKit calls; with the host still to be told.
    private var answeredHere: Set<String> = []
    private var answerTells: Set<String> = []
    /// Answered here and connected at the host before CallKit started it: connected once it has.
    private var connectPending: Set<String> = []
    private var started: Set<String> = []
    private var observer: CXCallObserver?
    private var otherCall = false

    private static var available: Bool {
        let region: String?
        if #available(iOS 16, *) {
            region = Locale.current.region?.identifier
        } else {
            region = Locale.current.regionCode
        }
        return region != "CN"
    }

    private override init() {
        let configuration = CXProviderConfiguration()
        configuration.supportsVideo = false
        configuration.maximumCallGroups = 1
        configuration.maximumCallsPerCallGroup = 1
        configuration.supportedHandleTypes = [.generic]
        // Who called stays in Ratspeak, never in the Phone app's Recents.
        configuration.includesCallsInRecents = false
        configuration.ringtoneSound = RatspeakCallKit.ringtone
        configuration.iconTemplateImageData = UIImage(named: RatspeakCallKit.icon)?.pngData()
        provider = CXProvider(configuration: configuration)
        super.init()
        provider.setDelegate(self, queue: RatspeakCallKit.queue)
    }

    /// A call CallKit rings for, unanswered: the page's own ringtone stays quiet.
    static var isRinging: Bool {
        guard let shared else { return false }
        return queue.sync { !shared.ringing.isEmpty }
    }

    /// The handle is generic and names no one: who calls is `localizedCallerName`'s.
    private static func update(name: String) -> CXCallUpdate {
        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: "Ratspeak")
        update.localizedCallerName = name
        update.hasVideo = false
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsDTMF = false
        return update
    }

    private func request(_ action: CXAction, own: Bool) {
        if own { self.own.insert(action.uuid) }
        controller.request(CXTransaction(action: action)) { error in
            guard let error else { return }
            RatspeakCallKit.queue.async {
                self.own.remove(action.uuid)
                // A call CallKit would not start goes on without it; the page and the host still have it.
                if let start = action as? CXStartCallAction, let key = self.key(for: start.callUUID) {
                    let tells = self.answerTells.contains(key)
                    self.forget(key)
                    if tells { RatspeakCallKit.tell(RatspeakCallKit.answer, key) }
                }
                // An end CallKit would not take still ends its call.
                if let end = action as? CXEndCallAction, let key = self.key(for: end.callUUID) {
                    self.forget(key)
                    self.provider.reportCall(with: end.callUUID, endedAt: nil, reason: .failed)
                }
            }
            RatspeakCallKit.log.notice("callkit_request_failed code=\((error as NSError).code, privacy: .public)")
        }
    }

    /// Tells the audio device whether CallKit holds a call, so it waits for CallKit's activation
    /// or activates the session itself.
    private func holding() {
        RatspeakAudioDevice.callKitManages(!accepted.isEmpty)
    }

    private func key(for uuid: UUID) -> String? {
        calls.first { $0.value == uuid }?.key
    }

    private func forget(_ key: String) {
        if let uuid = calls.removeValue(forKey: key) { accepted.remove(uuid) }
        outgoing.remove(key)
        ringing.remove(key)
        names.removeValue(forKey: key)
        answeredHere.remove(key)
        answerTells.remove(key)
        connectPending.remove(key)
        started.remove(key)
        holding()
        otherCallsChanged()
    }

    private static func tell(_ code: Int32, _ key: String, muted: Bool = false) {
        key.withCString { ratspeak_call_action(code, $0, muted) }
    }

    private static func ring(_ key: String, _ verdict: Int32) {
        key.withCString { ratspeak_call_ring($0, verdict) }
    }

    /// Focus, Do Not Disturb or the block list kept the call quiet: the page shows it silently.
    static func verdict(_ error: Error) -> Int32 {
        guard let error = error as? CXErrorCodeIncomingCallError else { return refused }
        switch error.code {
        case .filteredByDoNotDisturb, .filteredByBlockList: return filtered
        default: return refused
        }
    }

    // MARK: From ios_calls.rs

    @objc(reportIncoming:name:)
    static func reportIncoming(_ call: String, name: String) {
        place(call, name: name, answer: false)
    }

    /// A call from an alert's link, answered at once for Answer.
    @objc(reportLinked:name:answer:)
    static func reportLinked(_ call: String, name: String, answer: Bool) {
        place(call, name: name, answer: answer)
    }

    /// A ringing call: CallKit's at once with Ratspeak in the background (locked, or another app in
    /// front); otherwise held for the page, which rings it alone, and for Answer started here.
    private static func place(_ call: String, name: String, answer: Bool) {
        guard shared != nil else { return ring(call, unavailable) }
        DispatchQueue.main.async {
            guard UIApplication.shared.applicationState == .background else {
                held[call] = name
                if answer { _ = answerHere(call, tellHost: true) }
                return
            }
            report(call, name: name, answer: answer)
        }
    }

    /// Ratspeak went to the background with calls still ringing: CallKit's banner, or the lock
    /// screen's call screen, rings them now, and the page's ring stops.
    private static func handOver() {
        guard !held.isEmpty else { return }
        let calls = held
        held = [:]
        RatspeakRingtone.yieldIncoming()
        for (call, name) in calls { report(call, name: name, answer: false) }
    }

    /// Ratspeak is in front again: the calls CallKit still rings unanswered come back to the page,
    /// with no incoming UI of CallKit's left over them.
    private static func takeBack() {
        guard UIApplication.shared.applicationState == .active, let shared else { return }
        let back: [(String, String)] = queue.sync {
            let keys = shared.ringing.filter { !shared.outgoing.contains($0) }
            return keys.compactMap { key in
                guard let uuid = shared.calls[key] else { return nil }
                let name = shared.names[key] ?? ""
                shared.forget(key)
                shared.provider.reportCall(with: uuid, endedAt: nil, reason: .answeredElsewhere)
                return (key, name)
            }
        }
        guard !back.isEmpty else { return }
        for (call, name) in back { held[call] = name }
        RatspeakRingtone.resumeIncoming()
    }

    /// A held call answered in front becomes CallKit's as a started call, so CallKit draws no incoming
    /// UI and still activates its audio session; the host is told once CallKit takes it when
    /// `tellHost` (an alert's Answer), else the page answers it. On the main thread.
    private static func answerHere(_ call: String, tellHost: Bool) -> Bool {
        guard let shared, let name = held.removeValue(forKey: call) else { return false }
        queue.async {
            guard shared.calls[call] == nil else { return }
            let uuid = UUID()
            shared.calls[call] = uuid
            shared.names[call] = name
            shared.outgoing.insert(call)
            shared.answeredHere.insert(call)
            if tellHost { shared.answerTells.insert(call) }
            // The device waits for CallKit's activation from now, before the host opens the call's streams.
            shared.accepted.insert(uuid)
            shared.holding()
            shared.request(CXStartCallAction(call: uuid, handle: CXHandle(type: .generic, value: "Ratspeak")), own: true)
        }
        return true
    }

    private static func onMain<T>(_ work: () -> T) -> T {
        Thread.isMainThread ? work() : DispatchQueue.main.sync(execute: work)
    }

    /// From the page's Answer (`ios_call_answer`): a call held in front starts as CallKit's before the
    /// page answers it through the host.
    @objc(answerInApp:)
    static func answerInApp(_ call: String) -> Bool {
        onMain { answerHere(call, tellHost: false) }
    }

    /// The host refused the page's answer: the call CallKit started for it goes, and it rings here again.
    @objc(answerFailed:)
    static func answerFailed(_ call: String) {
        guard let shared else { return }
        let name: String? = queue.sync {
            guard shared.answeredHere.contains(call), let uuid = shared.calls[call] else { return nil }
            let name = shared.names[call] ?? ""
            shared.forget(call)
            shared.provider.reportCall(with: uuid, endedAt: nil, reason: .failed)
            return name
        }
        guard let name else { return }
        DispatchQueue.main.async { held[call] = name }
    }

    /// From `ios_calls::install`: calls ringing in front go to CallKit when Ratspeak goes to the
    /// background and come back when it returns, and leaving the front while a call rings tells the
    /// host it is no longer shown (`ratspeak_call_resigned`). The background, not resigning active:
    /// a permission prompt, Control Center or the app switcher leave the page on screen and ringing.
    @objc static func observeApp() {
        DispatchQueue.main.async {
            guard appObservers.isEmpty else { return }
            let center = NotificationCenter.default
            appObservers = [
                center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
                    handOver()
                },
                center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
                    DispatchQueue.main.asyncAfter(deadline: .now() + reclaimDelay) { takeBack() }
                },
                center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { _ in
                    ratspeak_call_resigned()
                },
            ]
        }
    }

    private static func report(_ call: String, name: String, answer: Bool) {
        guard let shared else { return ring(call, unavailable) }
        queue.async {
            guard shared.calls[call] == nil else { return }
            let uuid = UUID()
            shared.calls[call] = uuid
            shared.names[call] = name
            shared.ringing.insert(call)
            shared.provider.reportNewIncomingCall(with: uuid, update: update(name: name)) { error in
                guard let error else {
                    return queue.async {
                        guard shared.calls[call] == uuid else { return }
                        shared.accepted.insert(uuid)
                        shared.holding()
                        ring(call, ringsHere)
                        // Answer from the alert: CallKit answers, which answers through the host.
                        if answer, shared.ringing.contains(call) {
                            shared.request(CXAnswerCallAction(call: uuid), own: false)
                        }
                    }
                }
                // Focus or Do Not Disturb, a call already on, or no provider: the page's ringing screen
                // shows it instead, and the call's audio session is the device's own.
                queue.async {
                    if shared.calls[call] == uuid { shared.forget(call) }
                    ring(call, verdict(error))
                }
                log.notice("report_incoming_failed code=\((error as NSError).code, privacy: .public)")
            }
        }
    }

    /// From `ios_calls::install`: watch the phone's calls that are not Ratspeak's, so the host hears the
    /// line is busy while one is on.
    @objc static func observeOtherCalls() {
        guard let shared else { return }
        queue.async {
            guard shared.observer == nil else { return }
            let observer = CXCallObserver()
            observer.setDelegate(shared, queue: queue)
            shared.observer = observer
            shared.otherCallsChanged()
        }
    }

    /// On `queue`.
    private func otherCallsChanged() {
        let ours = Set(calls.values)
        let other = observer?.calls.contains { !$0.hasEnded && !ours.contains($0.uuid) } ?? false
        guard other != otherCall else { return }
        otherCall = other
        ratspeak_other_call(other)
    }

    @objc(updateCall:name:)
    static func updateCall(_ call: String, name: String) {
        guard let shared else { return }
        DispatchQueue.main.async {
            if held[call] != nil {
                held[call] = name
                return
            }
            queue.async {
                guard let uuid = shared.calls[call] else { return }
                shared.names[call] = name
                shared.provider.reportCall(with: uuid, updated: update(name: name))
            }
        }
    }

    /// The handle names no one, as an incoming call's: the lock screen shows `name`.
    @objc(startOutgoing:name:)
    static func startOutgoing(_ call: String, name: String) {
        guard let shared else { return }
        queue.async {
            guard shared.calls[call] == nil else { return }
            let uuid = UUID()
            shared.calls[call] = uuid
            shared.names[call] = name
            shared.outgoing.insert(call)
            let start = CXStartCallAction(call: uuid, handle: CXHandle(type: .generic, value: "Ratspeak"))
            shared.request(start, own: true)
        }
    }

    @objc(rekeyCall:to:)
    static func rekeyCall(_ from: String, to: String) {
        guard let shared else { return }
        queue.async {
            guard let uuid = shared.calls.removeValue(forKey: from) else { return }
            shared.calls[to] = uuid
            if shared.outgoing.remove(from) != nil { shared.outgoing.insert(to) }
            if let name = shared.names.removeValue(forKey: from) { shared.names[to] = name }
        }
    }

    /// An outgoing call, or one answered in front, was answered; or the page answered one CallKit rings.
    @objc(connected:)
    static func connected(_ call: String) {
        guard let shared else { return }
        DispatchQueue.main.async {
            // Answered in front by some other way than the page's Answer: CallKit's from now, connected.
            _ = answerHere(call, tellHost: false)
            queue.async {
                guard let uuid = shared.calls[call] else { return }
                if shared.answeredHere.contains(call) && !shared.started.contains(call) {
                    shared.connectPending.insert(call)
                } else if shared.outgoing.contains(call) {
                    shared.provider.reportOutgoingCall(with: uuid, connectedAt: nil)
                } else if shared.ringing.remove(call) != nil {
                    shared.request(CXAnswerCallAction(call: uuid), own: true)
                }
            }
        }
    }

    @objc(ended:reason:)
    static func ended(_ call: String, reason: Int) {
        guard let shared else { return }
        DispatchQueue.main.async {
            held.removeValue(forKey: call)
            queue.async {
                guard let uuid = shared.calls[call] else { return }
                shared.forget(call)
                shared.provider.reportCall(with: uuid, endedAt: nil, reason: endedReason(reason))
            }
        }
    }

    /// `ios_calls::End`'s order.
    private static func endedReason(_ code: Int) -> CXCallEndedReason {
        switch code {
        case 0: return .remoteEnded
        case 1: return .unanswered
        case 2: return .failed
        default: return .remoteEnded
        }
    }

    /// The host could not end the call (`ios_call_end`): CallKit's call ends here, with its audio
    /// session, so the phone is never left in a call it cannot end. The host is not told again.
    @objc(endLocally:)
    static func endLocally(_ call: String) {
        guard let shared else { return }
        DispatchQueue.main.async {
            held.removeValue(forKey: call)
            queue.async {
                guard let uuid = shared.calls[call] else { return }
                log.notice("callkit_end_local")
                shared.request(CXEndCallAction(call: uuid), own: true)
            }
        }
    }

    @objc(muted:on:)
    static func muted(_ call: String, on: Bool) {
        guard let shared else { return }
        queue.async {
            guard let uuid = shared.calls[call] else { return }
            shared.request(CXSetMutedCallAction(call: uuid, muted: on), own: true)
        }
    }

    /// Answer from Ratspeak Core's alert: a call held in front starts as CallKit's; one CallKit rings,
    /// CallKit answers; either answers through the host.
    @objc(answer:)
    static func answer(_ call: String) -> Bool {
        guard let shared else { return false }
        if onMain({ answerHere(call, tellHost: true) }) { return true }
        return queue.sync {
            guard let uuid = shared.calls[call], shared.ringing.contains(call) else { return false }
            shared.request(CXAnswerCallAction(call: uuid), own: false)
            return true
        }
    }

    // MARK: CXCallObserverDelegate, on `queue`

    func callObserver(_ callObserver: CXCallObserver, callChanged call: CXCall) {
        otherCallsChanged()
    }

    // MARK: CXProviderDelegate, on `queue`

    func providerDidReset(_ provider: CXProvider) {
        for key in calls.keys { RatspeakCallKit.tell(RatspeakCallKit.end, key) }
        calls = [:]
        outgoing = []
        ringing = []
        own = []
        accepted = []
        names = [:]
        answeredHere = []
        answerTells = []
        connectPending = []
        started = []
        holding()
    }

    func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
        own.remove(action.uuid)
        guard let key = key(for: action.callUUID) else { return action.fail() }
        accepted.insert(action.callUUID)
        holding()
        RatspeakAudioDevice.prepareCallSession()
        provider.reportOutgoingCall(with: action.callUUID, startedConnectingAt: nil)
        provider.reportCall(with: action.callUUID, updated: RatspeakCallKit.update(name: names[key] ?? ""))
        guard answeredHere.contains(key) else { return action.fulfill() }
        // Answered in front: the host told for an alert's Answer, and connected if the host already is.
        started.insert(key)
        let finish = {
            action.fulfill()
            if self.connectPending.remove(key) != nil {
                provider.reportOutgoingCall(with: action.callUUID, connectedAt: nil)
            }
        }
        guard answerTells.remove(key) != nil else { return finish() }
        let answer = {
            RatspeakCallKit.tell(RatspeakCallKit.answer, key)
            finish()
        }
        if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
            AVCaptureDevice.requestAccess(for: .audio) { _ in RatspeakCallKit.queue.async(execute: answer) }
        } else {
            answer()
        }
    }

    func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        guard let key = key(for: action.callUUID) else { return action.fail() }
        ringing.remove(key)
        // CallKit activates the session once this is fulfilled, in the call's category.
        RatspeakAudioDevice.prepareCallSession()
        if own.remove(action.uuid) != nil { return action.fulfill() }
        // The call records from the start, so the microphone is asked for first.
        let answer = {
            RatspeakCallKit.tell(RatspeakCallKit.answer, key)
            action.fulfill()
        }
        if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
            AVCaptureDevice.requestAccess(for: .audio) { _ in RatspeakCallKit.queue.async(execute: answer) }
        } else {
            answer()
        }
    }

    func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        if own.remove(action.uuid) == nil, let key = key(for: action.callUUID) {
            RatspeakCallKit.tell(RatspeakCallKit.end, key)
        }
        if let key = key(for: action.callUUID) { forget(key) }
        action.fulfill()
    }

    /// The host owns mute; CallKit's own (the lock screen, Control Center, AirPods) is told to it.
    func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
        let ours = own.remove(action.uuid) != nil
        RatspeakCallKit.log.notice("callkit_mute own=\(ours, privacy: .public) muted=\(action.isMuted, privacy: .public)")
        if !ours, let key = key(for: action.callUUID) {
            RatspeakCallKit.tell(RatspeakCallKit.mute, key, muted: action.isMuted)
        }
        action.fulfill()
    }

    func provider(_ provider: CXProvider, perform action: CXSetHeldCallAction) {
        action.fail()
    }

    /// CallKit activated the call's audio session: the call's engine starts, or starts again with
    /// its microphone.
    func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
        RatspeakAudioDevice.sessionActivated()
    }

    func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
        RatspeakAudioDevice.sessionDeactivated()
    }
}
