package org.ratspeak.android

import android.annotation.SuppressLint
import android.media.AudioDeviceInfo
import java.io.File
import org.ratspeak.core.client.IRatspeakProfileHandover
import org.ratspeak.core.client.RatspeakCore

/** Ratspeak's Android rules that need no framework, so unit tests reach them. */
object RatspeakWindowPolicy {
    private const val PLAY_STORE = "com.android.vending"
    private const val PLAY_LISTING = "https://play.google.com/store/apps/details?id=${RatspeakCore.PACKAGE}"
    private const val RELEASES = "https://github.com/ratspeak/ratspeak-core/releases/latest"

    /**
     * The host's profile in the one-package and Ratspeak 1.x layout, relative to
     * `dataDir`: the host's `PROFILE_ENTRIES` (`ratspeak-host`). Everything
     * else there (WebView data, caches, this app's own preferences) is
     * Ratspeak's and never moves.
     */
    val PROFILE_ENTRIES = listOf(
        ".ratspeak",
        ".ratspeak-namespace-ready",
        ".ratspeak-namespace-witness",
        "browser-access",
    )

    /** Null means the callback is lifecycle-only, not allocator pressure. */
    fun attachmentMemoryPressure(level: Int): Boolean? {
        if (level == 20 || level < 10) return null
        return level == 15 || level >= 60
    }

    /** Closed state emitted to Settings, independent of Android API level. */
    fun notificationAuthorizationState(
        runtimePermissionRequired: Boolean,
        runtimePermissionGranted: Boolean,
        notificationsEnabled: Boolean,
        messageChannelEnabled: Boolean,
    ): String {
        if (runtimePermissionRequired && !runtimePermissionGranted) return "denied"
        if (!notificationsEnabled || !messageChannelEnabled) return "denied"
        return "granted"
    }

    /** Ratspeak Core's store listing for a Play install, its GitHub releases otherwise. */
    fun networkDownloadUrl(installer: String?): String =
        if (installer == PLAY_STORE) PLAY_LISTING else RELEASES

    /**
     * The profile file `relative` names under `dataDir`, or null for anything
     * outside the host's entries: absolute paths, `..`, empty parts.
     */
    fun profileFile(dataDir: File, relative: String): File? {
        if (relative.isEmpty() || relative.length > 1024 || relative.startsWith("/")) return null
        val parts = relative.split('/')
        if (parts.any { it.isEmpty() || it == "." || it == ".." || it.any { c -> c.code < 0x20 } }) return null
        if (parts.first() !in PROFILE_ENTRIES) return null
        return File(dataDir, relative)
    }

    fun profileState(handedOver: Boolean, holdsEntry: Boolean): Int = when {
        handedOver -> IRatspeakProfileHandover.STATE_HANDED_OVER
        holdsEntry -> IRatspeakProfileHandover.STATE_HOLDING
        else -> IRatspeakProfileHandover.STATE_NONE
    }

    /** The first Ratspeak Core that keeps an Android move's empty folders and streams the listing. */
    val CORE_TAKES_PROFILE_FROM = listOf(1, 0, 1)

    /** In Ratspeak Core's manifest once it opens an encrypted profile. */
    const val CORE_OPENS_ENCRYPTED = "org.ratspeak.core.ENCRYPTED_PROFILES"

    /**
     * Whether a Ratspeak Core of `versionName` may take the profile: 1.0.1 or
     * newer, and for an `encrypted` one, one that says it opens those. One
     * that names no version is refused.
     */
    fun coreTakesProfile(versionName: String?, encrypted: Boolean, opensEncrypted: Boolean): Boolean {
        if (encrypted && !opensEncrypted) return false
        val parts = versionName?.substringBefore('-')?.split('.')?.map { it.toIntOrNull() ?: return false }
            ?: return false
        for (index in CORE_TAKES_PROFILE_FROM.indices) {
            val part = parts.getOrElse(index) { 0 }
            if (part != CORE_TAKES_PROFILE_FROM[index]) return part > CORE_TAKES_PROFILE_FROM[index]
        }
        return true
    }

    /**
     * Ratspeak Core's question, which claims a held profile first: the claim
     * stops the own host from starting again, then its lock says whether it
     * still serves (`STATE_BUSY`). Claim, then look: the own host locks, then
     * looks, so one of the two always sees the other.
     */
    fun claimedState(local: Int, claim: () -> Unit, ownHostServes: () -> Boolean): Int {
        if (local != IRatspeakProfileHandover.STATE_HOLDING) return local
        claim()
        return if (ownHostServes()) IRatspeakProfileHandover.STATE_BUSY else IRatspeakProfileHandover.STATE_HOLDING
    }

    /** Call routes are keyed by the call's link id. */
    fun validCallSessionToken(token: String): Boolean =
        token.length in 16..128 && token.all { it.isLetterOrDigit() || it == '-' || it == '_' }

    /** A call's playback waits for this much: Ratspeak 1.x's call prebuffer. */
    const val CALL_START_THRESHOLD_MS = 120
    const val MEMO_START_THRESHOLD_MS = 40
    /** How often a call's playback counts go to the shell. */
    const val CALL_STATS_NS = 2_000_000_000L

    fun startThresholdFrames(sampleRate: Int, call: Boolean): Int =
        sampleRate * (if (call) CALL_START_THRESHOLD_MS else MEMO_START_THRESHOLD_MS) / 1000

    fun statsDue(lastNanos: Long, nowNanos: Long): Boolean = nowNanos - lastNanos >= CALL_STATS_NS

    /** Pre-API31 AudioTrack has no public start-threshold control. */
    fun startupFrames(sdkInt: Int, capacityFrames: Int, acceptedThresholdFrames: Int): Int {
        val capacity = capacityFrames.coerceAtLeast(1)
        return if (sdkInt < 31) capacity else acceptedThresholdFrames.coerceIn(1, capacity)
    }

    fun startupPaddingFrames(requiredFrames: Int, submittedFrames: Long): Long =
        (requiredFrames.coerceAtLeast(1).toLong() - submittedFrames.coerceAtLeast(0L)).coerceAtLeast(0L)

    /**
     * Frames the listener has heard, from the track's last timestamp (frame
     * `stampFrame` presented at `stampNanos`) carried on to `nowNanos`. The
     * head counts what the mixer took, which runs ahead by the output's
     * latency (most on Bluetooth); never past it, and the head without a stamp.
     */
    fun presentedFrames(head: Long, stampFrame: Long?, stampNanos: Long, nowNanos: Long, sampleRate: Int): Long {
        if (stampFrame == null) return head
        val since = (nowNanos - stampNanos).coerceIn(0L, 60_000_000_000L)
        return (stampFrame + since * sampleRate / 1_000_000_000L).coerceIn(0L, head.coerceAtLeast(0L))
    }

    /**
     * Frames of the host's audio played, from the track's head: silence
     * written once, after `framesBeforePad` real frames and before the track
     * started, is not the host's.
     */
    fun playedFrames(head: Long, framesBeforePad: Long, padFrames: Long, realFrames: Long): Long {
        val played = when {
            head <= framesBeforePad -> head
            head <= framesBeforePad + padFrames -> framesBeforePad
            else -> head - padFrames
        }
        return played.coerceIn(0L, realFrames.coerceAtLeast(0L))
    }

    /** One output a call can use, for the page's Audio sheet. */
    data class CallOutput(val id: String, val kind: String, val name: String)

    /**
     * The page's route role: earpiece (a headset wins, as Android routes a call), speaker,
     * receiver (the phone's own earpiece over a headset), or one output's id (`dev-` and its
     * device id, or `ep-` and a Telecom endpoint's); anything else is earpiece.
     */
    fun callRole(role: String): String = when {
        role == "speaker" || role == "receiver" -> role
        role.startsWith("dev-") && role.drop(4).toIntOrNull() != null -> role
        role.startsWith("ep-") && role.length in 4..67 && role.drop(3).all { it in '0'..'9' || it in 'a'..'f' || it == '-' } -> role
        else -> "earpiece"
    }

    /** The device a `dev-` role names. */
    fun callRoleDevice(role: String): Int? = if (role.startsWith("dev-")) role.drop(4).toIntOrNull() else null

    /** A communication device as the page lists it, or null for one a call does not offer. */
    @SuppressLint("InlinedApi")
    fun callOutput(id: Int, type: Int, productName: String?): CallOutput? {
        val product = productName?.trim().orEmpty()
        return when (type) {
            AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> CallOutput("receiver", "receiver", "Phone")
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> CallOutput("speaker", "speaker", "Speaker")
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_BLE_SPEAKER,
            AudioDeviceInfo.TYPE_HEARING_AID -> CallOutput("dev-$id", "bluetooth", product.ifEmpty { "Bluetooth" })
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> CallOutput("dev-$id", "headphones", "Headphones")
            AudioDeviceInfo.TYPE_USB_HEADSET,
            AudioDeviceInfo.TYPE_USB_DEVICE -> CallOutput("dev-$id", "usb", product.ifEmpty { "USB audio" })
            else -> null
        }
    }

    /** The outputs as JSON (`outputs`, `current`), one per id. */
    fun callOutputsJson(outputs: List<CallOutput>, current: String?): String {
        val seen = HashSet<String>()
        val rows = outputs.filter { seen.add(it.id) }.joinToString(",") {
            "{\"id\":${jsonString(it.id)},\"kind\":${jsonString(it.kind)},\"name\":${jsonString(it.name)}}"
        }
        val currentJson = if (current != null && current in seen) ",\"current\":${jsonString(current)}" else ""
        return "{\"outputs\":[$rows]$currentJson}"
    }

    private fun jsonString(value: String): String {
        val out = StringBuilder("\"")
        for (c in value) {
            when {
                c == '"' -> out.append("\\\"")
                c == '\\' -> out.append("\\\\")
                c < ' ' -> out.append("\\u").append(String.format("%04x", c.code))
                else -> out.append(c)
            }
        }
        return out.append('"').toString()
    }
}
