package org.ratspeak.android

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTimestamp
import android.media.AudioTrack
import android.media.MediaRecorder
import android.os.Build
import android.os.Process
import androidx.core.content.ContextCompat
import java.util.concurrent.LinkedBlockingDeque
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

/**
 * The host's audio device: the host keeps the call and the memo codecs
 * and opens streams of 20 ms frames (16-bit mono PCM at 48 kHz) to this
 * window's connection. This records the microphone into `stream_in` and
 * plays `stream_out`; the shell carries the frames (`android_audio.rs`).
 * A call's playback reports what it played, ran dry and dropped every 2 s
 * and as it stops (`nativeStats`), which the shell logs and sends the host.
 */
@SuppressLint("StaticFieldLeak") // The application context only.
object RatspeakAudioDevice {
    const val CALL = "call"
    const val MEMO_RECORD = "memo_record"
    const val MEMO_PLAY = "memo_play"
    const val SAMPLE_RATE = 48_000
    const val FRAME_SAMPLES = 960
    const val FRAME_BYTES = FRAME_SAMPLES * 2
    private const val NONE = -1
    private const val TAG = "RatspeakAudioDevice"

    private val lock = Any()
    @Volatile private var appContext: Context? = null
    @Volatile private var session: Session? = null

    private class Session(val purpose: String, var streamIn: Int, var streamOut: Int) {
        var capture: Capture? = null
        @Volatile var output: Output? = null
    }

    @JvmStatic
    fun initialize(context: Context) {
        appContext = context.applicationContext
        RatspeakRingtone.initialize(context)
    }

    /** A call's audio is open, or waits for the host to open it again. */
    @JvmStatic
    fun callOpen(): Boolean = session?.purpose == CALL

    /** `audio_open`: streams the host opened (-1 for none); a newer open replaces any older. */
    @JvmStatic
    fun open(purpose: String, streamIn: Int, streamOut: Int): Boolean {
        val opened = openStreams(purpose, streamIn, streamOut)
        // A memo with no microphone or speaker ends rather than recording silence.
        if (!opened && purpose != CALL) runCatching { nativeInterrupted(if (purpose == MEMO_PLAY) streamOut else streamIn) }
        return opened
    }

    private fun openStreams(purpose: String, streamIn: Int, streamOut: Int): Boolean {
        val context = appContext ?: return false
        synchronized(lock) {
            val current = session
            if (current != null && !(purpose == CALL && current.purpose == CALL)) endLocked(context, current)
            val held = when (purpose) {
                CALL -> RatspeakCallAudio.ensure(context).also { RatspeakCallService.start(context) }
                MEMO_RECORD -> streamIn != NONE && RatspeakVoiceMemoAudio.startRecording(context, streamIn)
                MEMO_PLAY -> streamOut != NONE && RatspeakVoiceMemoAudio.startPlayback(context, streamOut)
                else -> false
            }
            if (!held && purpose != CALL) return false
            val next = session?.takeIf { it.purpose == CALL && purpose == CALL } ?: Session(purpose, NONE, NONE)
            stopStreamsLocked(next)
            next.streamIn = streamIn
            next.streamOut = streamOut
            session = next
            val captured = streamIn == NONE || startCapture(context, next, streamIn)
            if (!captured && purpose == MEMO_RECORD) {
                endLocked(context, next)
                return false
            }
            if (streamOut != NONE) {
                val usage = if (purpose == CALL) {
                    AudioAttributes.USAGE_VOICE_COMMUNICATION
                } else {
                    AudioAttributes.USAGE_MEDIA
                }
                next.output = Output(
                    streamOut,
                    usage,
                    reportPlayed = purpose == MEMO_PLAY,
                    callStreamIn = if (purpose == CALL) streamIn else null,
                ).also { it.start() }
            }
            return held && captured
        }
    }

    /** `audio_close`: the host ended these streams. */
    @JvmStatic
    fun close(streamIn: Int, streamOut: Int) {
        val context = appContext ?: return
        val ended = synchronized(lock) {
            val current = session ?: return
            val names = (streamIn != NONE && streamIn == current.streamIn) ||
                (streamOut != NONE && streamOut == current.streamOut)
            if (!names) return
            endLocked(context, current)
            current.purpose == CALL
        }
        if (ended) {
            RatspeakCallAudio.stop(context)
            RatspeakUiBridge.callEnded()
        }
    }

    /**
     * The connection went away: the host releases this device, and a call
     * goes on muted until it opens the streams again on the next attach.
     */
    @JvmStatic
    fun detached() {
        val context = appContext ?: return
        synchronized(lock) {
            val current = session ?: return
            if (current.purpose == CALL) {
                stopStreamsLocked(current)
                current.streamIn = NONE
                current.streamOut = NONE
            } else {
                endLocked(context, current)
            }
        }
    }

    /** The host's call ended, or went with the host: its audio, open or waiting for the streams again, ends. */
    internal fun hostCallEnded() {
        val context = appContext ?: return
        synchronized(lock) {
            session?.takeIf { it.purpose == CALL }?.let { endLocked(context, it) }
        }
        // Also a call primed before its streams opened: its proximity lock, mode and focus go too.
        RatspeakCallAudio.stop(context)
    }

    /** The page ended the call's route; a call the host cannot reach ends here too. */
    internal fun callRouteStopped() {
        val context = appContext ?: return
        val ended = synchronized(lock) {
            val current = session
            if (current == null || current.purpose != CALL ||
                current.streamIn != NONE || current.streamOut != NONE
            ) return
            endLocked(context, current)
            true
        }
        if (ended) RatspeakUiBridge.callEnded()
    }

    /** Android took the audio from a memo's stream: stop it and tell the host. */
    internal fun interrupted(stream: Int) {
        val context = appContext ?: return
        synchronized(lock) {
            val current = session ?: return
            if (current.purpose == CALL || (stream != current.streamIn && stream != current.streamOut)) return
            endLocked(context, current)
        }
        runCatching { nativeInterrupted(stream) }
    }

    /** A frame of `stream_out`, from the shell's thread. */
    @JvmStatic
    fun play(stream: Int, pcm: ByteArray) {
        session?.output?.takeIf { it.stream == stream }?.offer(pcm)
    }

    private fun endLocked(context: Context, current: Session) {
        stopStreamsLocked(current)
        if (current.purpose == CALL) {
            RatspeakCallService.stop()
        } else {
            RatspeakVoiceMemoAudio.stop(context, current.streamIn)
            RatspeakVoiceMemoAudio.stop(context, current.streamOut)
        }
        if (session === current) session = null
    }

    private fun stopStreamsLocked(current: Session) {
        current.capture?.stop()
        current.capture = null
        current.output?.stop()
        current.output = null
    }

    private fun startCapture(context: Context, current: Session, stream: Int): Boolean {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            Log.w(TAG, "capture_failed code=permission")
            return false
        }
        val capture = Capture(stream)
        if (!capture.start()) return false
        current.capture = capture
        return true
    }

    @JvmStatic private external fun nativeCaptured(stream: Int, pcm: ByteArray, length: Int)
    @JvmStatic private external fun nativePlayed(stream: Int, frames: Long)
    @JvmStatic private external fun nativeInterrupted(stream: Int)
    @JvmStatic private external fun nativeStats(
        streamIn: Int,
        streamOut: Int,
        played: Long,
        underruns: Long,
        dropped: Long,
        restarts: Long,
        closed: Boolean,
    )

    /** The microphone, read one frame at a time on its own thread. */
    private class Capture(val stream: Int) {
        @Volatile private var running = true
        private var record: AudioRecord? = null
        private var thread: Thread? = null

        @SuppressLint("MissingPermission") // Checked by startCapture.
        fun start(): Boolean {
            val minBuffer = AudioRecord.getMinBufferSize(
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
            )
            if (minBuffer <= 0) return false
            val created = try {
                AudioRecord(
                    MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    maxOf(minBuffer, FRAME_BYTES * 4),
                )
            } catch (_: Throwable) {
                return false
            }
            if (created.state != AudioRecord.STATE_INITIALIZED) {
                created.release()
                Log.w(TAG, "capture_failed code=initialize")
                return false
            }
            try {
                created.startRecording()
            } catch (_: Throwable) {
                created.release()
                Log.w(TAG, "capture_failed code=start")
                return false
            }
            record = created
            thread = Thread({ loop(created) }, "ratspeak-capture").apply { start() }
            return true
        }

        private fun loop(source: AudioRecord) {
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
            val frame = ByteArray(FRAME_BYTES)
            var filled = 0
            while (running) {
                val read = try {
                    source.read(frame, filled, FRAME_BYTES - filled)
                } catch (_: Throwable) {
                    -1
                }
                if (read < 0) break
                filled += read
                if (filled < FRAME_BYTES) continue
                filled = 0
                if (running) runCatching { nativeCaptured(stream, frame, FRAME_BYTES) }
            }
            // A microphone that failed while recording ends the memo, as a lost one does.
            if (running) {
                Log.w(TAG, "capture_failed code=read")
                interrupted(stream)
            }
        }

        fun stop() {
            running = false
            val current = record ?: return
            record = null
            try { current.stop() } catch (_: Throwable) {}
            thread?.let { if (it !== Thread.currentThread()) it.join(500) }
            thread = null
            try { current.release() } catch (_: Throwable) {}
        }
    }

    /**
     * `stream_out` through an AudioTrack, fed from a queue on its own thread.
     * A call drops its oldest frames past [CALL_QUEUE_FRAMES] to keep latency
     * down, starts with [RatspeakWindowPolicy.CALL_START_THRESHOLD_MS] in
     * hand (Ratspeak 1.x's call prebuffer, which rides out a late burst) and
     * reports its counts (a call has [callStreamIn]); a memo keeps up to
     * [MEMO_QUEUE_FRAMES] and reports what played (`audio_played`).
     */
    private class Output(
        val stream: Int,
        val usage: Int,
        val reportPlayed: Boolean,
        val callStreamIn: Int? = null,
    ) {
        private val queue = LinkedBlockingDeque<ByteArray>()
        private val capacity = if (reportPlayed) MEMO_QUEUE_FRAMES else CALL_QUEUE_FRAMES
        @Volatile private var running = true
        private var thread: Thread? = null
        private val dropped = AtomicLong()
        @Volatile private var heard = 0L
        @Volatile private var underruns = 0L

        fun start() {
            thread = Thread(::loop, "ratspeak-playback").apply { start() }
        }

        fun offer(pcm: ByteArray) {
            if (!running) return
            while (queue.size >= capacity) {
                if (queue.pollFirst() != null) dropped.incrementAndGet()
            }
            queue.offerLast(pcm)
        }

        fun stop() {
            running = false
            queue.clear()
            thread?.let { if (it !== Thread.currentThread()) it.join(500) }
            thread = null
            reportCall(closed = true)
        }

        /** A call's counts, in 20 ms frames since its open. */
        private fun reportCall(closed: Boolean) {
            val streamIn = callStreamIn ?: return
            runCatching { nativeStats(streamIn, stream, heard, underruns, dropped.get(), 0, closed) }
        }

        private fun loop() {
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
            val track = createTrack() ?: run {
                Log.w(TAG, "playback_failed code=initialize")
                failed()
                return
            }
            val capacityFrames = track.bufferCapacityInFrames.coerceAtLeast(1)
            val threshold = RatspeakWindowPolicy.startThresholdFrames(SAMPLE_RATE, call = callStreamIn != null)
            val startup = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val accepted = try {
                    track.setStartThresholdInFrames(threshold.coerceAtMost(capacityFrames))
                } catch (_: Throwable) {
                    capacityFrames
                }
                RatspeakWindowPolicy.startupFrames(Build.VERSION.SDK_INT, capacityFrames, accepted)
            } else {
                RatspeakWindowPolicy.startupFrames(Build.VERSION.SDK_INT, capacityFrames, capacityFrames)
            }
            var started = false
            var realFrames = 0L
            var framesBeforePad = 0L
            var padFrames = 0L
            var reported = -1L
            var lastReport = 0L
            var lastStats = System.nanoTime()
            val stamp = AudioTimestamp()
            try {
                while (running) {
                    val frame = queue.pollFirst(FRAME_MS.toLong(), TimeUnit.MILLISECONDS)
                    if (frame != null) {
                        // A blocking write into a full track that is not playing never returns.
                        if (!started && realFrames + padFrames + frame.size / 2 > capacityFrames) {
                            track.play()
                            started = true
                        }
                        val written = track.write(frame, 0, frame.size, AudioTrack.WRITE_BLOCKING)
                        if (written < 0) {
                            failed()
                            break
                        }
                        realFrames += written / 2
                        if (!started && realFrames + padFrames >= startup) {
                            track.play()
                            started = true
                        }
                    } else if (!started && realFrames > 0 && padFrames == 0L) {
                        // Short of the start threshold with nothing queued: pad once so it plays.
                        val pad = RatspeakWindowPolicy.startupPaddingFrames(startup, realFrames)
                        if (pad > 0) {
                            framesBeforePad = realFrames
                            padFrames = pad
                            track.write(ShortArray(pad.toInt()), 0, pad.toInt(), AudioTrack.WRITE_BLOCKING)
                        }
                        track.play()
                        started = true
                    }
                    if (callStreamIn != null) {
                        val now = System.nanoTime()
                        if (!RatspeakWindowPolicy.statsDue(lastStats, now)) continue
                        lastStats = now
                        if (started) {
                            val head = track.playbackHeadPosition.toLong() and 0xffff_ffffL
                            heard = RatspeakWindowPolicy.playedFrames(head, framesBeforePad, padFrames, realFrames) /
                                FRAME_SAMPLES
                            underruns = track.underrunCount.toLong()
                        }
                        reportCall(closed = false)
                        continue
                    }
                    if (!reportPlayed || !started) continue
                    val now = System.nanoTime()
                    if (now - lastReport < REPORT_NS) continue
                    lastReport = now
                    val head = track.playbackHeadPosition.toLong() and 0xffff_ffffL
                    val stamped = track.getTimestamp(stamp)
                    val heard = RatspeakWindowPolicy.presentedFrames(
                        head,
                        if (stamped) stamp.framePosition else null,
                        stamp.nanoTime,
                        System.nanoTime(),
                        SAMPLE_RATE,
                    )
                    // The host counts whole 20 ms frames.
                    val played = RatspeakWindowPolicy.playedFrames(heard, framesBeforePad, padFrames, realFrames) /
                        FRAME_SAMPLES
                    if (played != reported) {
                        reported = played
                        runCatching { nativePlayed(stream, played) }
                    }
                }
            } catch (_: Throwable) {
                Log.w(TAG, "playback_failed code=write")
                failed()
            } finally {
                if (callStreamIn != null && started) {
                    try {
                        val head = track.playbackHeadPosition.toLong() and 0xffff_ffffL
                        heard = RatspeakWindowPolicy.playedFrames(head, framesBeforePad, padFrames, realFrames) /
                            FRAME_SAMPLES
                        underruns = track.underrunCount.toLong()
                    } catch (_: Throwable) {}
                }
                try { track.pause() } catch (_: Throwable) {}
                try { track.flush() } catch (_: Throwable) {}
                try { track.stop() } catch (_: Throwable) {}
                try { track.release() } catch (_: Throwable) {}
            }
        }

        /** A memo that cannot play would never reach its end; a call goes on unheard. */
        private fun failed() {
            if (reportPlayed && running) interrupted(stream)
        }

        private fun createTrack(): AudioTrack? {
            val minBuffer = AudioTrack.getMinBufferSize(
                SAMPLE_RATE,
                AudioFormat.CHANNEL_OUT_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
            )
            if (minBuffer <= 0) return null
            val target = maxOf(minBuffer * 2, SAMPLE_RATE * 2 * TARGET_BUFFER_MS / 1000)
            val created = try {
                AudioTrack.Builder()
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(usage)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build(),
                    )
                    .setAudioFormat(
                        AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(SAMPLE_RATE)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                            .build(),
                    )
                    .setBufferSizeInBytes(target - target % 2)
                    .setTransferMode(AudioTrack.MODE_STREAM)
                    .build()
            } catch (_: Throwable) {
                return null
            }
            if (created.state != AudioTrack.STATE_INITIALIZED) {
                try { created.release() } catch (_: Throwable) {}
                return null
            }
            return created
        }
    }

    private const val FRAME_MS = 20
    private const val TARGET_BUFFER_MS = 220
    private const val CALL_QUEUE_FRAMES = 25
    private const val MEMO_QUEUE_FRAMES = 500
    private const val REPORT_NS = 100_000_000L
}
