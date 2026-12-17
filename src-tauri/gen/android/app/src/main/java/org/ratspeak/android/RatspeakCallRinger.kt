package org.ratspeak.android

import android.annotation.SuppressLint
import android.app.NotificationManager
import android.content.Context
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings

/**
 * A ringing call's one ring, in `:alerts`, for as long as the host says the call rings, whether or not the
 * window's call screen shows it: Ratspeak's own tone, looped ([RatspeakRingtone], `USAGE_NOTIFICATION_RINGTONE`),
 * and the phone's call vibration, as the phone is set ([RatspeakCallPolicy.ring]): silent, vibrate, normal,
 * and Do Not Disturb's rule for calls. It stops on answer, decline or the call's end.
 */
@SuppressLint("StaticFieldLeak") // The application context only.
object RatspeakCallRinger {
    private val pattern = longArrayOf(0, 800, 800)
    @Volatile private var context: Context? = null
    @Volatile private var ringing = false
    private val main = Handler(Looper.getMainLooper())
    // A ring loops until stopped; this ends one whose stop never came (the host gone, `:alerts` unbound).
    private val cutoff = Runnable { stop() }

    fun start(context: Context) {
        val app = context.applicationContext
        this.context = app
        if (ringing) return
        main.removeCallbacks(cutoff)
        main.postDelayed(cutoff, RatspeakCallPolicy.RING_TIMEOUT_MS)
        val ring = RatspeakCallPolicy.ring(
            ringerMode = app.getSystemService(AudioManager::class.java)?.ringerMode ?: RatspeakCallPolicy.RINGER_NORMAL,
            interruptionFilter = app.getSystemService(NotificationManager::class.java)?.currentInterruptionFilter ?: 0,
            callsFromAnyone = callsFromAnyone(app),
            vibrateForCalls = vibrateForCalls(app),
        )
        ringing = true
        if (ring.tone) {
            RatspeakRingtone.initialize(app)
            RatspeakRingtone.play("incoming")
        }
        if (ring.vibrate) vibrator(app)?.let(::vibrate)
    }

    fun stop() {
        main.removeCallbacks(cutoff)
        if (!ringing) return
        ringing = false
        RatspeakRingtone.stop()
        context?.let(::vibrator)?.cancel()
    }

    /** Do Not Disturb's call rule for a caller who is no phone contact. */
    private fun callsFromAnyone(context: Context): Boolean {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try {
                return manager.matchesCallFilter(Uri.fromParts("ratspeak", "caller", null))
            } catch (_: SecurityException) {
                // Read the policy below.
            }
        }
        val policy = manager.notificationPolicy ?: return false
        val calls = policy.priorityCategories and NotificationManager.Policy.PRIORITY_CATEGORY_CALLS != 0
        return calls && policy.priorityCallSenders == NotificationManager.Policy.PRIORITY_SENDERS_ANY
    }

    private fun vibrateForCalls(context: Context): Boolean =
        Settings.System.getInt(context.contentResolver, "vibrate_when_ringing", 0) == 1

    private fun vibrator(context: Context): Vibrator? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            context.getSystemService(VibratorManager::class.java)?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Vibrator::class.java)
        }

    private fun vibrate(vibrator: Vibrator) {
        val effect = VibrationEffect.createWaveform(pattern, 0)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            vibrator.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_RINGTONE))
        } else {
            @Suppress("DEPRECATION")
            vibrator.vibrate(effect, android.media.AudioAttributes.Builder()
                .setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build())
        }
    }
}
