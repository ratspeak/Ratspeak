package org.ratspeak.android

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler
import android.os.Looper

/**
 * A voice message's hold on Android's audio while the host records or plays
 * it through this window: focus, and the communication mode a recording
 * opens the microphone under. Each hold names its stream, so a late release
 * for an earlier one never ends the next. Losing the focus stops the stream
 * and tells the host ([RatspeakAudioDevice.interrupted]).
 */
object RatspeakVoiceMemoAudio {
    private const val TAG = "RatspeakVoiceMemoAudio"
    private const val NONE = -1
    private val lock = Any()
    private val handler = Handler(Looper.getMainLooper())
    private var focusRequest: AudioFocusRequest? = null
    @Volatile private var recordingStream = NONE
    @Volatile private var playbackStream = NONE
    private var previousMode = AudioManager.MODE_NORMAL

    @JvmStatic
    fun isActive(): Boolean = recordingStream != NONE || playbackStream != NONE

    internal fun startRecording(context: Context, stream: Int): Boolean = synchronized(lock) {
        if (recordingStream == stream) return true
        if (isActive() || RatspeakCallAudio.isActive()) return fail("audio_owner_busy")
        val manager = context.applicationContext.getSystemService(AudioManager::class.java)
            ?: return fail("audio_manager")
        previousMode = manager.mode
        if (!requestFocus(manager, stream, AudioAttributes.USAGE_VOICE_COMMUNICATION,
                AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)) {
            return fail("audio_focus")
        }
        try {
            // The capture mode calls open the microphone under, with no call route.
            manager.mode = AudioManager.MODE_IN_COMMUNICATION
        } catch (_: Throwable) {
            releaseAudio(manager)
            return fail("communication_mode")
        }
        recordingStream = stream
        true
    }

    internal fun startPlayback(context: Context, stream: Int): Boolean = synchronized(lock) {
        if (playbackStream == stream) return true
        if (isActive() || RatspeakCallAudio.isActive()) return fail("audio_owner_busy")
        val manager = context.applicationContext.getSystemService(AudioManager::class.java)
            ?: return fail("audio_manager")
        previousMode = manager.mode
        if (!requestFocus(manager, stream, AudioAttributes.USAGE_MEDIA, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)) {
            return fail("playback_audio_focus")
        }
        try {
            manager.mode = AudioManager.MODE_NORMAL
        } catch (_: Throwable) {
            releaseAudio(manager)
            return fail("playback_mode")
        }
        playbackStream = stream
        true
    }

    /** Releases the hold `stream` has, if it has one. */
    internal fun stop(context: Context, stream: Int) = synchronized(lock) {
        if (stream == NONE || (recordingStream != stream && playbackStream != stream)) return@synchronized
        if (recordingStream == stream) recordingStream = NONE
        if (playbackStream == stream) playbackStream = NONE
        context.applicationContext.getSystemService(AudioManager::class.java)?.let(::releaseAudio)
    }

    private fun fail(code: String): Boolean {
        // Never the stream or the selected audio device.
        Log.w(TAG, "start_failed code=$code")
        return false
    }

    private fun requestFocus(manager: AudioManager, stream: Int, usage: Int, gain: Int): Boolean {
        val attributes = AudioAttributes.Builder()
            .setUsage(usage)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        val request = AudioFocusRequest.Builder(gain)
            .setAudioAttributes(attributes)
            .setOnAudioFocusChangeListener({ change ->
                if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                    handler.post { focusLost(stream) }
                }
            }, handler)
            .build()
        val granted = try {
            manager.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        } catch (_: Throwable) {
            false
        }
        if (granted) focusRequest = request
        return granted
    }

    private fun focusLost(stream: Int) {
        val current = synchronized(lock) { recordingStream == stream || playbackStream == stream }
        if (!current) return
        Log.w(TAG, "audio_interrupted code=focus_loss")
        RatspeakAudioDevice.interrupted(stream)
    }

    private fun releaseAudio(manager: AudioManager) {
        if (!RatspeakCallAudio.isActive()) {
            try { manager.mode = previousMode } catch (_: Throwable) {}
        }
        focusRequest?.let { try { manager.abandonAudioFocusRequest(it) } catch (_: Throwable) {} }
        focusRequest = null
    }
}
