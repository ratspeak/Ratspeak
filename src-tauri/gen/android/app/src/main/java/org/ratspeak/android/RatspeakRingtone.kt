package org.ratspeak.android

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Build
import android.os.Handler
import android.os.Looper
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin

/**
 * Call tones and the call's communication route, in this window's process
 * beside the call audio: Android ties a communication device to the process
 * that asked for it. The page reaches this through the shell's own
 * `voice_ringtone_*` and `voice_call_audio_route` commands. Ringback and the
 * timeout cue are the call's own audio (`USAGE_VOICE_COMMUNICATION`), so
 * Telecom's endpoint carries them and they stop only when the page says;
 * the incoming ring is `:alerts`' alone.
 */
object RatspeakRingtone {
    private const val CALL_RINGTONE_SAMPLE_RATE = 44100
    private const val CALL_RINGTONE_LOOP_MS = 3200L
    private const val CALL_RINGTONE_E5_HZ = 659.255114
    private const val CALL_RINGTONE_G5_HZ = 783.990872
    private const val CALL_RINGTONE_B5_HZ = 987.766603
    private const val CALL_RINGTONE_OUTGOING_VOLUME = 0.18
    private const val CALL_RINGTONE_INCOMING_VOLUME = 0.36
    private const val CALL_RINGTONE_INCOMING_GLIDE_CENTS = 7.0
    private const val CALL_RINGTONE_OUTGOING_GLIDE_CENTS = -4.0
    private const val CALL_RINGTONE_INCOMING_ATTACK_MS = 6L
    private const val CALL_RINGTONE_OUTGOING_ATTACK_MS = 9L
    private const val CALL_RINGTONE_INCOMING_RELEASE_MS = 52L
    private const val CALL_RINGTONE_OUTGOING_RELEASE_MS = 64L
    private const val CALL_TIMEOUT_CUE_MS = 520L
    private const val CALL_TIMEOUT_CUE_VOLUME = 0.20
    private const val CALL_TIMEOUT_CUE_GLIDE_CENTS = -6.0
    private const val CALL_TIMEOUT_CUE_ATTACK_MS = 7L
    private const val CALL_TIMEOUT_CUE_RELEASE_MS = 58L
    private val CALL_RINGTONE_INCOMING_START_MS = longArrayOf(0L, 150L, 300L, 780L, 920L, 1070L)
    private val CALL_RINGTONE_INCOMING_FREQ_HZ = doubleArrayOf(
        CALL_RINGTONE_E5_HZ,
        CALL_RINGTONE_G5_HZ,
        CALL_RINGTONE_B5_HZ,
        CALL_RINGTONE_B5_HZ,
        CALL_RINGTONE_G5_HZ,
        CALL_RINGTONE_E5_HZ
    )
    private val CALL_RINGTONE_INCOMING_DURATION_MS = longArrayOf(112L, 112L, 168L, 84L, 112L, 176L)
    private val CALL_RINGTONE_INCOMING_NOTE_GAIN = doubleArrayOf(1.00, 1.00, 1.00, 0.88, 0.92, 0.96)
    private val CALL_RINGTONE_OUTGOING_START_MS = longArrayOf(0L, 180L, 1560L, 1710L)
    private val CALL_RINGTONE_OUTGOING_FREQ_HZ = doubleArrayOf(
        CALL_RINGTONE_G5_HZ,
        CALL_RINGTONE_E5_HZ,
        CALL_RINGTONE_G5_HZ,
        CALL_RINGTONE_E5_HZ
    )
    private val CALL_RINGTONE_OUTGOING_DURATION_MS = longArrayOf(118L, 190L, 96L, 160L)
    private val CALL_RINGTONE_OUTGOING_NOTE_GAIN = doubleArrayOf(0.82, 0.88, 0.68, 0.72)
    private val CALL_TIMEOUT_CUE_START_MS = longArrayOf(0L, 112L, 238L)
    private val CALL_TIMEOUT_CUE_FREQ_HZ = doubleArrayOf(
        CALL_RINGTONE_B5_HZ,
        CALL_RINGTONE_G5_HZ,
        CALL_RINGTONE_E5_HZ
    )
    private val CALL_TIMEOUT_CUE_DURATION_MS = longArrayOf(88L, 104L, 168L)
    private val CALL_TIMEOUT_CUE_NOTE_GAIN = doubleArrayOf(0.82, 0.74, 0.68)
    private val CALL_RINGTONE_INCOMING_PARTIALS = doubleArrayOf(0.74, 0.18, 0.08)
    private val CALL_RINGTONE_OUTGOING_PARTIALS = doubleArrayOf(0.80, 0.15, 0.05)

    private val handler = Handler(Looper.getMainLooper())
    @Volatile private var appContext: Context? = null
    private var callRingtoneGeneration = 0
    private var callRingtoneMode: String? = null
    private var callRingtoneTrack: AudioTrack? = null
    private var callRingtoneFocusRequest: AudioFocusRequest? = null
    private val callRingtoneFocusListener = AudioManager.OnAudioFocusChangeListener { change ->
        if (callRingtoneMode == "incoming" &&
            (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT)) {
            handler.post { stopNativeCallRingtone() }
        }
    }

    @JvmStatic
    fun initialize(context: Context) {
        appContext = context.applicationContext
    }

    @JvmStatic
    fun play(mode: String): Boolean = runOnMainForBoolean { startNativeCallRingtone(mode) }

    @JvmStatic
    fun stop() {
        handler.post { stopNativeCallRingtone() }
    }

    /** `action` is prime, start or stop, as the page's route command names it. */
    @JvmStatic
    fun route(action: String, role: String, sessionToken: String): Boolean =
        runOnMainForBoolean {
            when (action) {
                "prime" -> primeNativeCallAudioRoute(role)
                "start" -> updateNativeCallAudioRoute(role, sessionToken)
                "stop" -> stopNativeCallAudioRoute()
                else -> false
            }
        }

    /** The call's outputs as JSON, for the page's Audio sheet. */
    @JvmStatic
    fun outputs(): String = appContext?.let { RatspeakCallAudio.outputs(it) }
        ?: RatspeakWindowPolicy.callOutputsJson(emptyList(), null)

    private fun normalizedCallRingtoneMode(mode: String): String {
        return when {
            mode.equals("incoming", ignoreCase = true) -> "incoming"
            mode.equals("timeout", ignoreCase = true) -> "timeout"
            else -> "outgoing"
        }
    }

    private fun startNativeCallRingtone(mode: String): Boolean {
        val normalizedMode = normalizedCallRingtoneMode(mode)
        stopNativeCallRingtone()
        callRingtoneMode = normalizedMode
        callRingtoneGeneration++
        val generation = callRingtoneGeneration
        configureCallRingtoneRoute(normalizedMode)
        if (!requestCallRingtoneAudioFocus(normalizedMode)) {
            if (callRingtoneGeneration == generation) stopNativeCallRingtone()
            return false
        }
        val started = playNativeCallRingtoneLoop(normalizedMode, generation)
        if (!started && callRingtoneGeneration == generation) stopNativeCallRingtone()
        return started
    }

    private fun stopNativeCallRingtone() {
        callRingtoneGeneration++
        callRingtoneMode = null
        callRingtoneTrack?.let { track ->
            try { track.stop() } catch (_: Throwable) {}
            try { track.release() } catch (_: Throwable) {}
        }
        callRingtoneTrack = null
        abandonCallRingtoneAudioFocus()
        if (!RatspeakCallAudio.isActive() && !RatspeakCallService.telecomOwnsAudio()) {
            restoreCallAudioRoute()
        }
    }

    private fun requestCallRingtoneAudioFocus(mode: String): Boolean {
        // The call's own focus covers its tones: Telecom's, or the call audio's.
        if (mode != "incoming" && (RatspeakCallService.telecomOwnsAudio() || RatspeakCallAudio.isActive())) return true
        val audioManager = appContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return false
        val attributes = callRingtoneAudioAttributes(mode)
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(attributes)
            .setOnAudioFocusChangeListener(callRingtoneFocusListener, handler)
            .build()
        val result = audioManager.requestAudioFocus(request)
        if (result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) callRingtoneFocusRequest = request
        return result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    }

    private fun abandonCallRingtoneAudioFocus() {
        val audioManager = appContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        callRingtoneFocusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
        callRingtoneFocusRequest = null
    }

    private fun callRingtoneAudioAttributes(mode: String): AudioAttributes {
        val usage = if (mode == "incoming") {
            AudioAttributes.USAGE_NOTIFICATION_RINGTONE
        } else {
            AudioAttributes.USAGE_VOICE_COMMUNICATION
        }
        return AudioAttributes.Builder()
            .setUsage(usage)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
    }

    private fun configureCallRingtoneRoute(mode: String) {
        val audioManager = appContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        if (mode == "incoming") {
            if (!RatspeakCallAudio.isActive()) {
                restoreCallAudioRoute()
                audioManager.mode = AudioManager.MODE_RINGTONE
            }
            return
        }
        if (!RatspeakCallAudio.isActive() && !RatspeakCallService.telecomOwnsAudio()) {
            configureCommunicationRoute(preferEarpiece = true)
        }
    }

    private fun primeNativeCallAudioRoute(role: String): Boolean {
        val context = appContext ?: return false
        if (!RatspeakCallAudio.prime(context, role)) {
            Log.d("Ratspeak", "LXST pending call audio route could not start")
            return false
        }
        return true
    }

    private fun updateNativeCallAudioRoute(role: String, sessionToken: String): Boolean {
        val context = appContext ?: return false
        if (!RatspeakCallAudio.start(context, sessionToken, role)) {
            Log.d("Ratspeak", "LXST call audio route could not start")
            return false
        }
        return true
    }

    private fun stopNativeCallAudioRoute(waitForNoProximity: Boolean = true): Boolean {
        val context = appContext ?: return false
        RatspeakCallAudio.stop(context, waitForNoProximity)
        return true
    }

    private fun configureCommunicationRoute(preferEarpiece: Boolean) {
        val audioManager = appContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
        @Suppress("DEPRECATION")
        audioManager.isSpeakerphoneOn = !preferEarpiece
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val route = RatspeakCallAudio.selectDevice(audioManager, preferEarpiece)
            if (route != null) {
                try {
                    val current = audioManager.communicationDevice
                    if (current != null && current.type != route.type) {
                        audioManager.clearCommunicationDevice()
                    }
                    if (!audioManager.setCommunicationDevice(route)) {
                        @Suppress("DEPRECATION")
                        audioManager.isSpeakerphoneOn = !preferEarpiece
                    }
                } catch (_: Throwable) {
                    @Suppress("DEPRECATION")
                    audioManager.isSpeakerphoneOn = !preferEarpiece
                }
            } else {
                try { audioManager.clearCommunicationDevice() } catch (_: Throwable) {}
            }
        } else {
            @Suppress("DEPRECATION")
            audioManager.isSpeakerphoneOn = !preferEarpiece
        }
    }

    private fun restoreCallAudioRoute() {
        val audioManager = appContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        @Suppress("DEPRECATION")
        audioManager.isSpeakerphoneOn = false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try { audioManager.clearCommunicationDevice() } catch (_: Throwable) {}
        } else {
            @Suppress("DEPRECATION")
            audioManager.isSpeakerphoneOn = false
        }
        audioManager.mode = AudioManager.MODE_NORMAL
    }

    private fun callRingtoneSequenceMs(mode: String): Long {
        return if (mode == "timeout") CALL_TIMEOUT_CUE_MS else CALL_RINGTONE_LOOP_MS
    }

    private fun callRingtoneNoteCount(mode: String): Int {
        return when (mode) {
            "incoming" -> CALL_RINGTONE_INCOMING_FREQ_HZ.size
            "timeout" -> CALL_TIMEOUT_CUE_FREQ_HZ.size
            else -> CALL_RINGTONE_OUTGOING_FREQ_HZ.size
        }
    }

    private fun callRingtoneNoteStartMs(mode: String, noteIndex: Int): Long {
        return when (mode) {
            "incoming" -> CALL_RINGTONE_INCOMING_START_MS[noteIndex]
            "timeout" -> CALL_TIMEOUT_CUE_START_MS[noteIndex]
            else -> CALL_RINGTONE_OUTGOING_START_MS[noteIndex]
        }
    }

    private fun callRingtoneNoteFrequency(mode: String, noteIndex: Int): Double {
        return when (mode) {
            "incoming" -> CALL_RINGTONE_INCOMING_FREQ_HZ[noteIndex]
            "timeout" -> CALL_TIMEOUT_CUE_FREQ_HZ[noteIndex]
            else -> CALL_RINGTONE_OUTGOING_FREQ_HZ[noteIndex]
        }
    }

    private fun callRingtoneNoteDurationMs(mode: String, noteIndex: Int): Long {
        return when (mode) {
            "incoming" -> CALL_RINGTONE_INCOMING_DURATION_MS[noteIndex]
            "timeout" -> CALL_TIMEOUT_CUE_DURATION_MS[noteIndex]
            else -> CALL_RINGTONE_OUTGOING_DURATION_MS[noteIndex]
        }
    }

    private fun callRingtoneNoteGain(mode: String, noteIndex: Int): Double {
        return when (mode) {
            "incoming" -> CALL_RINGTONE_INCOMING_NOTE_GAIN[noteIndex]
            "timeout" -> CALL_TIMEOUT_CUE_NOTE_GAIN[noteIndex]
            else -> CALL_RINGTONE_OUTGOING_NOTE_GAIN[noteIndex]
        }
    }

    private fun callRingtonePartials(mode: String): DoubleArray {
        return if (mode == "incoming") CALL_RINGTONE_INCOMING_PARTIALS
        else CALL_RINGTONE_OUTGOING_PARTIALS
    }

    private fun callRingtoneVolume(mode: String): Double {
        return when (mode) {
            "incoming" -> CALL_RINGTONE_INCOMING_VOLUME
            "timeout" -> CALL_TIMEOUT_CUE_VOLUME
            else -> CALL_RINGTONE_OUTGOING_VOLUME
        }
    }

    private fun callRingtoneGlideCents(mode: String): Double {
        return when (mode) {
            "incoming" -> CALL_RINGTONE_INCOMING_GLIDE_CENTS
            "timeout" -> CALL_TIMEOUT_CUE_GLIDE_CENTS
            else -> CALL_RINGTONE_OUTGOING_GLIDE_CENTS
        }
    }

    private fun callRingtoneAttackMs(mode: String): Long {
        return when (mode) {
            "incoming" -> CALL_RINGTONE_INCOMING_ATTACK_MS
            "timeout" -> CALL_TIMEOUT_CUE_ATTACK_MS
            else -> CALL_RINGTONE_OUTGOING_ATTACK_MS
        }
    }

    private fun callRingtoneReleaseMs(mode: String): Long {
        return when (mode) {
            "incoming" -> CALL_RINGTONE_INCOMING_RELEASE_MS
            "timeout" -> CALL_TIMEOUT_CUE_RELEASE_MS
            else -> CALL_RINGTONE_OUTGOING_RELEASE_MS
        }
    }

    private fun playNativeCallRingtoneLoop(mode: String, generation: Int): Boolean {
        val pcm = buildNativeCallRingtonePcm(mode)
        val frameCount = pcm.size / 2
        if (callRingtoneGeneration != generation) return false
        val track = try {
            AudioTrack.Builder()
                .setAudioAttributes(callRingtoneAudioAttributes(mode))
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(CALL_RINGTONE_SAMPLE_RATE)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build()
                )
                .setTransferMode(AudioTrack.MODE_STATIC)
                .setBufferSizeInBytes(pcm.size)
                .build()
        } catch (_: Throwable) {
            return false
        }
        try {
            val written = track.write(pcm, 0, pcm.size)
            if (written != pcm.size) {
                try { track.release() } catch (_: Throwable) {}
                return false
            }
            if (mode != "timeout") {
                track.setLoopPoints(0, frameCount, -1)
            }
            callRingtoneTrack = track
            track.play()
            if (mode == "timeout") {
                handler.postDelayed({
                    if (callRingtoneGeneration == generation && callRingtoneMode == "timeout") {
                        stopNativeCallRingtone()
                    }
                }, CALL_TIMEOUT_CUE_MS + 80L)
            }
            return track.playState == AudioTrack.PLAYSTATE_PLAYING
        } catch (_: Throwable) {
            if (callRingtoneTrack === track) callRingtoneTrack = null
            try { track.release() } catch (_: Throwable) {}
            return false
        }
    }

    private fun buildNativeCallRingtonePcm(mode: String): ByteArray {
        val volume = callRingtoneVolume(mode)
        val partials = callRingtonePartials(mode)
        val totalSamples = ((CALL_RINGTONE_SAMPLE_RATE * callRingtoneSequenceMs(mode)) / 1000L)
            .toInt()
            .coerceAtLeast(1)
        val samples = DoubleArray(totalSamples)
        for (noteIndex in 0 until callRingtoneNoteCount(mode)) {
            mixNativeCallTone(
                samples,
                callRingtoneNoteStartMs(mode, noteIndex),
                callRingtoneNoteFrequency(mode, noteIndex),
                callRingtoneNoteDurationMs(mode, noteIndex),
                volume,
                callRingtoneNoteGain(mode, noteIndex),
                callRingtoneGlideCents(mode),
                callRingtoneAttackMs(mode),
                callRingtoneReleaseMs(mode),
                partials
            )
        }
        return samplesToPcm16(samples)
    }

    private fun raisedCosine(progress: Double): Double {
        val x = progress.coerceIn(0.0, 1.0)
        return 0.5 - (0.5 * cos(PI * x))
    }

    private fun mixNativeCallTone(
        output: DoubleArray,
        startMs: Long,
        freq: Double,
        durationMs: Long,
        volume: Double,
        noteGain: Double,
        glideCents: Double,
        attackMs: Long,
        releaseMs: Long,
        partials: DoubleArray
    ) {
        val sampleCount = ((CALL_RINGTONE_SAMPLE_RATE * durationMs) / 1000L).toInt()
        val startSample = ((CALL_RINGTONE_SAMPLE_RATE * startMs) / 1000L).toInt()
        val attackDurationMs = attackMs.toDouble().coerceAtLeast(1.0)
        val releaseDurationMs = releaseMs.toDouble().coerceAtLeast(1.0)
        val secondPartialPhase = 0.35 * PI
        val airPartialPhase = 0.10 * PI
        var phase = 0.0
        for (i in 0 until sampleCount) {
            val outputIndex = startSample + i
            if (outputIndex !in output.indices) break
            val progress = if (sampleCount > 1) i.toDouble() / (sampleCount - 1).toDouble() else 0.0
            val elapsedMs = (i.toDouble() * 1000.0) / CALL_RINGTONE_SAMPLE_RATE.toDouble()
            val remainingMs = ((sampleCount - i - 1).toDouble() * 1000.0) /
                CALL_RINGTONE_SAMPLE_RATE.toDouble()
            val instantFreq = freq * 2.0.pow((glideCents * progress) / 1200.0)
            phase += (2.0 * PI * instantFreq) / CALL_RINGTONE_SAMPLE_RATE.toDouble()
            var envelope = raisedCosine(elapsedMs / attackDurationMs)
            if (remainingMs < releaseDurationMs) {
                envelope *= raisedCosine(remainingMs / releaseDurationMs)
            }
            val tone = (partials[0] * sin(phase)) +
                (partials[1] * sin((phase * 2.0) + secondPartialPhase)) +
                (partials[2] * sin((phase * 1.5) + airPartialPhase))
            val sample = (tone * envelope * volume * noteGain)
                .coerceIn(-1.0, 1.0)
            output[outputIndex] = (output[outputIndex] + sample).coerceIn(-1.0, 1.0)
        }
    }

    private fun samplesToPcm16(samples: DoubleArray): ByteArray {
        val bytes = ByteArray(samples.size * 2)
        for (i in samples.indices) {
            val shortValue = (samples[i].coerceIn(-1.0, 1.0) * Short.MAX_VALUE).toInt().toShort()
            val offset = i * 2
            bytes[offset] = (shortValue.toInt() and 0xff).toByte()
            bytes[offset + 1] = ((shortValue.toInt() shr 8) and 0xff).toByte()
        }
        return bytes
    }

    private fun runOnMainForBoolean(timeoutMs: Long = 500L, block: () -> Boolean): Boolean {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            return try { block() } catch (_: Throwable) { false }
        }
        val latch = CountDownLatch(1)
        var result = false
        handler.post {
            result = try { block() } catch (_: Throwable) { false }
            latch.countDown()
        }
        return try {
            latch.await(timeoutMs, TimeUnit.MILLISECONDS) && result
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            false
        }
    }
}
