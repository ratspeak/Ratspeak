package org.ratspeak.android

import android.Manifest
import android.annotation.SuppressLint
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.telecom.DisconnectCause
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.telecom.CallAttributesCompat
import androidx.core.telecom.CallControlResult
import androidx.core.telecom.CallControlScope
import androidx.core.telecom.CallEndpointCompat
import androidx.core.telecom.CallsManager
import androidx.core.telecom.extensions.LocalCallSilenceExtension
import androidx.core.telecom.util.ExperimentalAppActions
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * A call in this window's process: a `phoneCall` foreground service
 * from the answer or the dial until the call ends, and while its streams are open, so a call goes on
 * with the window in the background, locked or swiped away. It posts the ongoing call's notification
 * (the caller, the running timer, Hang up) and holds the call with Core-Telecom, so watches, cars and
 * Bluetooth see it and a phone call that rings during it is the phone app's to offer, ending ours if
 * taken (no hold). Telecom owns the call's route and focus: the page's route asks it for an endpoint,
 * and its route changes reach the page. Mute stays the host's, joined to Telecom's call silence and
 * the system's mute. The page tells it the call ([update]); the host's commands run through the shell,
 * whose call follower (`android_calls.rs`) says when the host has a call and when it ended, so a call
 * with no window left ends here as the host's did ([hostCallEnded]).
 */
// Core-Telecom 1.0.1's call extensions (call silence) are opt-in.
@OptIn(ExperimentalAppActions::class)
class RatspeakCallService : Service() {
    /**
     * The call the page shows: its link, the caller, its direction, when it was answered, the host's
     * mute as the page shows it, and whether this person ended it.
     */
    data class Call(
        val link: String?,
        val name: String?,
        val address: String?,
        val incoming: Boolean,
        val since: Long?,
        val muted: Boolean = false,
        val ending: Boolean = false,
    )

    companion object {
        private const val NOTIFICATION_ID = 7
        private const val HANG_UP = 0
        private const val ANSWER = 1
        private const val MUTE = 2
        private const val UNMUTE = 3
        /** How long a finished call waits for Telecom's disconnect before the service stops. */
        private const val DISCONNECT_WAIT_MS = 2_000L
        @Volatile private var call: Call? = null
        @Volatile private var streams = false
        @Volatile private var running: RatspeakCallService? = null
        /** Telecom refused this call, so its route and focus are [RatspeakCallAudio]'s. */
        @Volatile private var telecomRefused = false
        /** The host has a call for this window: ringing, dialing or live. */
        @Volatile private var hostCall = false
        /** The host went with the call: Telecom's call ends as failed. */
        @Volatile private var hostLost = false
        /** The call this person hung up from the ongoing notification. */
        @Volatile private var hungUp: String? = null
        private val main = Handler(Looper.getMainLooper())
        private val route = RatspeakCallPolicy.Route()

        /** The service and its Telecom call change on the main thread only; the page and the shell call from theirs. */
        private fun onMain(work: () -> Unit) {
            if (Looper.myLooper() == Looper.getMainLooper()) work() else main.post(work)
        }

        /** A call's streams opened ([RatspeakAudioDevice]). */
        internal fun start(context: Context) = onMain {
            streams = true
            ensure(context)
        }

        /** A call's streams closed. A service stopped before its promotion crashes the app, so it stops itself after. */
        internal fun stop() = onMain {
            streams = false
            reconcile()
        }

        /** The page's call, or none once it ended. */
        internal fun update(context: Context, next: Call?) = onMain {
            val previous = call
            if (next?.link != previous?.link) {
                telecomRefused = false
                hostLost = false
                hungUp = null
            }
            call = next
            if (next != null) {
                if (!ensure(context)) refuse(context)
            } else {
                reconcile()
            }
            if (previous != next) running?.refresh()
        }

        /** The ongoing notification's Hang up ([RatspeakCallHangUpReceiver]), or Telecom ending the call. */
        internal fun hangUp() {
            hungUp = call?.link
            runCatching { nativeCallAction(HANG_UP, call?.link ?: "") }
        }

        /** The shell's follower: the host has a call for this window. */
        @JvmStatic
        fun hostCallStarted() {
            hostCall = true
        }

        /**
         * The shell's follower: the host's call ended, or went with the host (`lost`). A page may never
         * say so (its window swiped away), so the call's audio, Telecom's call and the ongoing
         * notification go here, and a window gone before it leaves the process with them.
         */
        @JvmStatic
        fun hostCallEnded(link: String, lost: Boolean) {
            hostCall = false
            main.post {
                if (RatspeakCallPolicy.hostEndsPageCall(call?.link, link, lost)) {
                    if (lost) hostLost = true
                    RatspeakAudioDevice.hostCallEnded()
                    if (call != null) {
                        call = null
                        reconcile()
                    }
                }
                RatspeakUiBridge.callEnded()
            }
        }

        /** Whether the host has a call for this window, the page shows one, or the service still runs. */
        internal fun hostHasCall(): Boolean = hostCall

        internal fun pageHasCall(): Boolean = call != null

        internal fun serviceRunning(): Boolean = running != null

        /** Telecom holds the page's call, from its dial or answer until Telecom refuses it: route and focus are Telecom's. */
        internal fun telecomOwnsAudio(): Boolean = call?.name != null && !telecomRefused

        /** The page's route role, asked of Telecom once its call lists its endpoints. */
        internal fun requestRoute(role: String) {
            route.want(role)?.let { running?.requestEndpoint(it) }
        }

        /** The page's route stopped. */
        internal fun routeStopped() = route.stop()

        /** Telecom's endpoints for the page's Audio sheet. */
        internal fun outputsJson(): String = route.json()

        /** Whether Telecom plays the call from the earpiece, or null before it says. */
        internal fun onEarpiece(): Boolean? = route.onEarpiece()

        private fun wanted() = streams || call != null

        private fun ensure(context: Context): Boolean {
            if (running != null) {
                running?.refresh()
                return true
            }
            return try {
                ContextCompat.startForegroundService(context, Intent(context, RatspeakCallService::class.java))
                true
            } catch (_: Throwable) {
                // Android refuses a call service from the background; the call goes on while the window is seen.
                Log.w("RatspeakCallService", "start_failed")
                false
            }
        }

        private fun refuse(context: Context) {
            if (telecomRefused) return
            telecomRefused = true
            RatspeakCallAudio.telecomUnavailable(context)
        }

        private fun reconcile() {
            val service = running ?: return
            if (wanted()) service.refresh() else service.finish()
        }

        @JvmStatic private external fun nativeCallAction(action: Int, link: String)
        @JvmStatic private external fun nativeRouteChanged()
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var telecom: Job? = null
    @Volatile private var telecomCall: CallControlScope? = null
    private var telecomLink: String? = null
    private var telecomActive = false
    /** Our own disconnect is under way: Telecom's echo of it is not the person's. */
    private var endingHere = false
    /** The page's last word on this call: this person ended it. */
    private var endedHere = false
    private var silence: LocalCallSilenceExtension? = null
    private var silenced = false
    private var systemMuted = false
    @Volatile private var endpointsById: Map<String, CallEndpointCompat> = emptyMap()
    /** Telecom's disconnect of the call that just ended, which the service waits for before it stops. */
    private var disconnecting: Job? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            promote()
        } catch (_: Throwable) {
            Log.w("RatspeakCallService", "foreground_failed")
        }
        running = this
        // Ratspeak's own host (without Ratspeak Core) carries the call while the window is away.
        RatspeakStandalone.callActive(true)
        if (!wanted()) finish() else refresh()
        return START_NOT_STICKY
    }

    /** The ongoing notification and Telecom follow the page's call. */
    private fun refresh() {
        if (running !== this) return
        runCatching { promote() }
        followTelecom(call)
    }

    private fun finish() {
        followTelecom(null)
        stopForeground(STOP_FOREGROUND_REMOVE)
        val ending = disconnecting ?: return stopSelf()
        scope.launch {
            withTimeoutOrNull(DISCONNECT_WAIT_MS) { ending.join() }
            if (wanted()) refresh() else stopSelf()
        }
    }

    override fun onDestroy() {
        if (running === this) running = null
        RatspeakStandalone.callActive(false)
        scope.cancel()
        super.onDestroy()
        RatspeakUiBridge.callEnded()
    }

    // ServiceCompat drops the types below Android 10, where they do not exist.
    @SuppressLint("InlinedApi")
    private fun promote() {
        val current = call
        val notification = RatspeakCallNotifications.ongoing(this, current)
        var types = ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
        // A microphone service without the permission fails its promotion; a listen-only call goes without.
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            types = types or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        }
        ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, types)
    }

    /** Core-Telecom holds the call from the answer or the dial; it ends with ours, as whoever ended it did. */
    private fun followTelecom(current: Call?) {
        val link = current?.link
        if (link != null && link == telecomLink) endedHere = current.ending
        if (link == null || link != telecomLink) {
            val held = telecom
            val control = telecomCall
            if (control != null) {
                endingHere = true
                val local = endedHere || (telecomLink != null && hungUp == telecomLink)
                val cause = DisconnectCause(RatspeakCallPolicy.disconnectCause(local, hostLost))
                // The call's coroutine goes once Telecom has the cause, not before.
                disconnecting = scope.launch {
                    runCatching { control.disconnect(cause) }
                    held?.cancel()
                }
            } else {
                held?.cancel()
            }
            if (telecomLink != null) route.reset()
            telecom = null
            telecomCall = null
            telecomLink = null
            telecomActive = false
            silence = null
            silenced = false
            systemMuted = false
            endpointsById = emptyMap()
        }
        // Telecom shows the caller's name, so it waits for the page's.
        if (current == null || link == null || current.name == null || telecomLink != null) {
            telecomCall?.let { control ->
                if (current?.since != null) activate(control, current)
                current?.let { syncSilence(it.muted) }
            }
            return
        }
        telecomLink = link
        endingHere = false
        endedHere = current.ending
        val attributes = CallAttributesCompat(
            RatspeakCallPolicy.callerName(current.name),
            Uri.fromParts("ratspeak", current.address ?: link, null),
            if (current.incoming) CallAttributesCompat.DIRECTION_INCOMING else CallAttributesCompat.DIRECTION_OUTGOING,
            CallAttributesCompat.CALL_TYPE_AUDIO_CALL,
            0,
        )
        telecom = scope.launch {
            try {
                val manager = CallsManager(this@RatspeakCallService)
                manager.registerAppWithTelecom(CallsManager.CAPABILITY_BASELINE)
                manager.addCallWithExtensions(
                    attributes,
                    onAnswer = { runCatching { nativeCallAction(ANSWER, link) } },
                    onDisconnect = {
                        if (RatspeakCallPolicy.telecomEndsCall(call?.link, link, endingHere)) {
                            endedHere = true
                            hangUp()
                        }
                    },
                    onSetActive = {},
                    // No hold: the phone app's call took the line.
                    onSetInactive = { if (RatspeakCallPolicy.telecomEndsCall(call?.link, link, endingHere)) hangUp() },
                ) {
                    val initial = call?.takeIf { it.link == link }?.muted == true
                    val extension = addLocalCallSilenceExtension(initial) { requested -> silenceRequested(link, requested) }
                    onCall { held(this, link, extension, initial) }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Throwable) {
                Log.w("RatspeakCallService", "telecom_unavailable")
                if (telecomLink == link) refuse(this@RatspeakCallService)
            }
        }
    }

    private fun held(control: CallControlScope, link: String, extension: LocalCallSilenceExtension, initial: Boolean) {
        if (telecomLink != link) return
        telecomCall = control
        silence = extension
        silenced = initial
        RatspeakCallAudio.telecomTookCall(this)
        control.launch { control.availableEndpoints.collect(::endpointsChanged) }
        control.launch { control.currentCallEndpoint.collect(::currentChanged) }
        control.launch { control.isMuted.collect { muted -> systemMuteChanged(link, muted) } }
        call?.takeIf { it.link == link }?.let {
            if (it.since != null) activate(control, it)
            syncSilence(it.muted)
        }
    }

    private fun endpoint(compat: CallEndpointCompat) =
        RatspeakCallPolicy.Endpoint(compat.identifier.toString(), compat.type, compat.name.toString())

    private fun endpointsChanged(list: List<CallEndpointCompat>) {
        endpointsById = list.associateBy { it.identifier.toString() }
        route.endpoints(list.map(::endpoint))?.let(::requestEndpoint)
        runCatching { nativeRouteChanged() }
    }

    private fun currentChanged(compat: CallEndpointCompat) {
        val current = endpoint(compat)
        route.current(current)?.let(::requestEndpoint)
        RatspeakCallAudio.endpointChanged(this, current.type == RatspeakCallPolicy.ENDPOINT_EARPIECE)
        runCatching { nativeRouteChanged() }
    }

    private fun requestEndpoint(target: RatspeakCallPolicy.Endpoint) {
        val control = telecomCall ?: return
        val endpoint = endpointsById[target.id] ?: return
        scope.launch {
            val result = runCatching { control.requestEndpointChange(endpoint) }.getOrNull()
            if (result !is CallControlResult.Success) route.failed()
        }
    }

    /** The system's mute (the shade, a headset) reaches the host; the host's own never comes back here. */
    private fun systemMuteChanged(link: String, muted: Boolean) {
        val previous = systemMuted
        systemMuted = muted
        val page = call?.takeIf { it.link == link } ?: return
        if (RatspeakCallPolicy.forwardsSystemMute(previous, muted, page.muted)) mute(link, muted)
    }

    /** A watch's or car's call silence request runs the host's mute. */
    private fun silenceRequested(link: String, requested: Boolean) {
        val page = call?.takeIf { it.link == link } ?: return
        if (RatspeakCallPolicy.forwardsSilence(requested, page.muted)) mute(link, requested)
    }

    private fun mute(link: String, muted: Boolean) {
        runCatching { nativeCallAction(if (muted) MUTE else UNMUTE, link) }
    }

    /** The host's mute, as the page shows it, reaches watches and cars. */
    private fun syncSilence(muted: Boolean) {
        val extension = silence ?: return
        if (muted == silenced) return
        silenced = muted
        scope.launch { runCatching { extension.updateIsLocallySilenced(muted) } }
    }

    private fun activate(control: CallControlScope, current: Call) {
        if (telecomActive) return
        telecomActive = true
        scope.launch {
            runCatching {
                if (current.incoming) control.answer(CallAttributesCompat.CALL_TYPE_AUDIO_CALL) else control.setActive()
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
