package org.ratspeak.android

import android.telecom.DisconnectCause
import kotlin.math.abs
import kotlin.math.floor

/**
 * The call flow's Android rules that need no framework, so unit tests
 * reach them: whether a ringing call sounds or vibrates, the copy and channels of the call
 * notifications, whether Settings asks for the lock-screen ring, which audio modes mean the phone is
 * on another call, the caller's face, as the page's identicon draws it, and how Core-Telecom's call
 * follows the page's: its route, mute and end.
 */
object RatspeakCallPolicy {
    const val RINGING_CHANNEL = "ratspeak_calls_ringing"
    const val ONGOING_CHANNEL = "ratspeak_call_active"
    const val MISSED_CHANNEL = "ratspeak_missed_calls"
    /** Ratspeak 1.x's call channel, replaced by the ringing one. */
    const val LEGACY_CALL_CHANNEL = "ratspeak_calls"

    /** The system's backstop: a ringing call's notification goes after this. */
    const val RING_TIMEOUT_MS = 65_000L

    const val UNNAMED = "Ratspeak call"
    const val INCOMING = "Incoming call"
    const val CALLING = "Calling…"
    const val CONNECTING = "Connecting…"
    const val MISSED = "Missed call"

    /** `AudioManager`'s ringer modes and `NotificationManager`'s interruption filters, by value. */
    const val RINGER_SILENT = 0
    const val RINGER_VIBRATE = 1
    const val RINGER_NORMAL = 2
    const val FILTER_ALL = 1
    const val FILTER_PRIORITY = 2

    /** How a ringing call is heard: its tone, its vibration, both or neither. */
    data class Ring(val tone: Boolean, val vibrate: Boolean)

    /**
     * Silent rings with neither, vibrate with vibration alone, and normal with the tone, and vibration
     * when the phone vibrates for calls. Do Not Disturb lets it ring only when calls from anyone may
     * (`callsFromAnyone`: priority calls from any sender, or the system's own call filter said so).
     */
    fun ring(ringerMode: Int, interruptionFilter: Int, callsFromAnyone: Boolean, vibrateForCalls: Boolean): Ring {
        val quiet = Ring(tone = false, vibrate = false)
        val allowed = when (interruptionFilter) {
            FILTER_ALL, 0 -> true
            FILTER_PRIORITY -> callsFromAnyone
            else -> false
        }
        if (!allowed) return quiet
        return when (ringerMode) {
            RINGER_SILENT -> quiet
            RINGER_VIBRATE -> Ring(tone = false, vibrate = true)
            else -> Ring(tone = true, vibrate = vibrateForCalls)
        }
    }

    /** The name a call notification shows: the caller's, or "Ratspeak call" with Hide callers. */
    fun callerName(name: String?): String = name?.trim()?.takeIf { it.isNotEmpty() } ?: UNNAMED

    /** A missed call's title: the caller, or Ratspeak with Hide callers. */
    fun missedTitle(name: String?): String = name?.trim()?.takeIf { it.isNotEmpty() } ?: "Ratspeak"

    /** Settings › Notifications asks once for the lock-screen ring, only while Android withholds it. */
    fun asksForFullScreen(sdk: Int, allowed: Boolean, dismissed: Boolean): Boolean =
        sdk >= 34 && !allowed && !dismissed

    /**
     * `AudioManager`'s modes for a call that is not Ratspeak's: a phone call (2), a call being screened
     * (4) or redirected (5). Ratspeak's own call is `MODE_IN_COMMUNICATION` (3), never one of these.
     */
    fun otherCall(audioMode: Int): Boolean = audioMode == 2 || audioMode == 4 || audioMode == 5

    /** Core-Telecom's endpoint types (`CallEndpointCompat.TYPE_*`), by value. */
    const val ENDPOINT_EARPIECE = 1
    const val ENDPOINT_BLUETOOTH = 2
    const val ENDPOINT_WIRED_HEADSET = 3
    const val ENDPOINT_SPEAKER = 4

    /** One of Telecom's call endpoints: its identifier, type and name. */
    data class Endpoint(val id: String, val type: Int, val name: String)

    /** An endpoint as the page's Audio sheet lists it; the phone's earpiece and speaker carry their roles as ids. */
    fun endpointOutput(endpoint: Endpoint): RatspeakWindowPolicy.CallOutput {
        val name = endpoint.name.trim().take(64)
        val id = "ep-${endpoint.id}"
        return when (endpoint.type) {
            ENDPOINT_EARPIECE -> RatspeakWindowPolicy.CallOutput("receiver", "receiver", "Phone")
            ENDPOINT_SPEAKER -> RatspeakWindowPolicy.CallOutput("speaker", "speaker", "Speaker")
            ENDPOINT_BLUETOOTH -> RatspeakWindowPolicy.CallOutput(id, "bluetooth", name.ifEmpty { "Bluetooth" })
            ENDPOINT_WIRED_HEADSET -> RatspeakWindowPolicy.CallOutput(id, "headphones", "Headphones")
            else -> RatspeakWindowPolicy.CallOutput(id, "other", name.ifEmpty { "Audio" })
        }
    }

    /** Telecom's endpoints and the current one as `voice_call_audio_outputs` JSON. */
    fun endpointsJson(endpoints: List<Endpoint>, current: Endpoint?): String =
        RatspeakWindowPolicy.callOutputsJson(endpoints.map(::endpointOutput), current?.let { endpointOutput(it).id })

    /**
     * The endpoint a page role names: `speaker`, `receiver` (the phone's own earpiece), or an output's
     * id; anything else, or one Telecom does not list, is the call's default route, where Bluetooth and
     * then a wired headset win over the earpiece, as Android routes a call, and a headset in use stays.
     */
    fun endpointFor(role: String, endpoints: List<Endpoint>, current: Endpoint?): Endpoint? {
        fun first(type: Int) = endpoints.firstOrNull { it.type == type }
        val named = when {
            role == "speaker" -> first(ENDPOINT_SPEAKER)
            role == "receiver" -> first(ENDPOINT_EARPIECE)
            role.startsWith("ep-") -> endpoints.firstOrNull { endpointOutput(it).id == role }
            else -> null
        }
        if (named != null) return named
        current?.takeIf { it in endpoints && (it.type == ENDPOINT_BLUETOOTH || it.type == ENDPOINT_WIRED_HEADSET) }
            ?.let { return it }
        return first(ENDPOINT_BLUETOOTH) ?: first(ENDPOINT_WIRED_HEADSET) ?: first(ENDPOINT_EARPIECE)
            ?: first(ENDPOINT_SPEAKER) ?: endpoints.firstOrNull()
    }

    /**
     * The page's route against Telecom's endpoints. A role is asked of Telecom once per change, so the
     * page's periodic resync never undoes a route the system chose; one asked before Telecom's call
     * lists its endpoints waits for them.
     */
    class Route {
        private var wanted = "earpiece"
        private var applied: String? = null
        private var endpoints: List<Endpoint> = emptyList()
        private var current: Endpoint? = null

        /** The endpoint to request for `role` now, if any. */
        @Synchronized fun want(role: String): Endpoint? {
            wanted = role
            return due()
        }

        @Synchronized fun endpoints(list: List<Endpoint>): Endpoint? {
            endpoints = list
            return due()
        }

        @Synchronized fun current(endpoint: Endpoint): Endpoint? {
            current = endpoint
            return due()
        }

        /** Telecom refused the request: the next resync asks again. */
        @Synchronized fun failed() {
            applied = null
        }

        /** Telecom's call went; the role stays for the next. */
        @Synchronized fun reset() {
            applied = null
            endpoints = emptyList()
            current = null
        }

        /** The page's route stopped: the next call starts on the default. */
        @Synchronized fun stop() {
            reset()
            wanted = "earpiece"
        }

        @Synchronized fun json(): String = endpointsJson(endpoints, current)

        /** Whether the call plays from the phone's earpiece, or null before Telecom says. */
        @Synchronized fun onEarpiece(): Boolean? = current?.let { it.type == ENDPOINT_EARPIECE }

        private fun due(): Endpoint? {
            val now = current ?: return null
            if (endpoints.isEmpty() || wanted == applied) return null
            applied = wanted
            return endpointFor(wanted, endpoints, now)?.takeIf { it != now }
        }
    }

    /** The system's mute (Telecom's `isMuted`) reaches the host only as a change that differs from the page's. */
    fun forwardsSystemMute(previous: Boolean, muted: Boolean, page: Boolean): Boolean = muted != previous && muted != page

    /** A watch's or car's call silence request reaches the host only when it differs from the page's mute. */
    fun forwardsSilence(requested: Boolean, page: Boolean): Boolean = requested != page

    /** Telecom's end or hold of `telecomLink` reaches the host only while the page has that call, never after our own disconnect. */
    fun telecomEndsCall(pageLink: String?, telecomLink: String, disconnecting: Boolean): Boolean =
        !disconnecting && pageLink == telecomLink

    /**
     * Telecom's call ends as this person ended it (End, Hang up, Decline), as failed when the host went
     * with it (Ratspeak Core stopped), or as the other side ended it.
     */
    fun disconnectCause(endedHere: Boolean, hostLost: Boolean): Int = when {
        endedHere -> DisconnectCause.LOCAL
        hostLost -> DisconnectCause.ERROR
        else -> DisconnectCause.REMOTE
    }

    /**
     * The host's call ended (`ended`, empty when it had no link or the host has no call), or went with
     * the host (`lost`): the page's call goes with it unless the page already shows another.
     */
    fun hostEndsPageCall(pageLink: String?, ended: String, lost: Boolean): Boolean =
        lost || ended.isEmpty() || pageLink == null || pageLink == ended

    /**
     * Phones never end a call for the window: the process outlives its swiped-away
     * window while the host has a call for it (ringing, dialing or live), the page's call is held, the
     * call service still runs, or the call's audio is open.
     */
    fun keepsProcess(hostCall: Boolean, pageCall: Boolean, callService: Boolean, callAudio: Boolean): Boolean =
        hostCall || pageCall || callService || callAudio

    /**
     * The page's identicon (`ui_kit.js` `blockies`, after download13/blockies): an 8 × 8 grid, mirrored,
     * of three colours from a seeded PRNG over the caller's address. Returns the grid's ARGB colours,
     * row by row.
     */
    fun identicon(seed: String): IntArray {
        val state = LongArray(4)
        for (i in seed.indices) {
            val slot = i % 4
            // JavaScript: (s << 5) - s + c, the shift on the 32-bit value, the rest in doubles.
            state[slot] = (state[slot].toInt() shl 5).toLong() - state[slot] + seed[i].code
        }
        fun rand(): Double {
            val s0 = state[0].toInt()
            val t = s0 xor (s0 shl 11)
            state[0] = state[1]
            state[1] = state[2]
            state[2] = state[3]
            val s3 = state[3].toInt()
            state[3] = (s3 xor (s3 shr 19) xor t xor (t shr 8)).toLong() and 0xFFFFFFFFL
            return state[3].toDouble() / 2147483648.0
        }
        fun colour(): Int {
            val h = floor(rand() * 360)
            val s = rand() * 60 + 40
            val l = (rand() + rand() + rand() + rand()) * 25
            return hsl(h, s / 100, l / 100)
        }
        val primary = colour()
        val background = colour()
        val spot = colour()
        val grid = IntArray(64)
        for (y in 0 until 8) {
            val row = IntArray(4) { floor(rand() * 2.3).toInt() }
            for (x in 0 until 8) {
                val value = if (x < 4) row[x] else row[7 - x]
                grid[y * 8 + x] = when (value) {
                    0 -> background
                    1 -> primary
                    else -> spot
                }
            }
        }
        return grid
    }

    /** CSS `hsl()` to opaque ARGB, rounded as browsers round. */
    fun hsl(hue: Double, saturation: Double, lightness: Double): Int {
        val c = (1 - abs(2 * lightness - 1)) * saturation
        val hp = (hue % 360) / 60
        val x = c * (1 - abs(hp % 2 - 1))
        val (r, g, b) = when {
            hp < 1 -> Triple(c, x, 0.0)
            hp < 2 -> Triple(x, c, 0.0)
            hp < 3 -> Triple(0.0, c, x)
            hp < 4 -> Triple(0.0, x, c)
            hp < 5 -> Triple(x, 0.0, c)
            else -> Triple(c, 0.0, x)
        }
        val m = lightness - c / 2
        fun channel(v: Double) = Math.round((v + m) * 255).toInt().coerceIn(0, 255)
        return (0xFF shl 24) or (channel(r) shl 16) or (channel(g) shl 8) or channel(b)
    }
}
