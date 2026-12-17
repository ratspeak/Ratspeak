@file:Suppress("DEPRECATION")

package org.ratspeak.android

import android.content.Context
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.telephony.PhoneStateListener
import android.telephony.TelephonyManager
import java.util.concurrent.Executor

/**
 * Whether the phone is on a call that is not Ratspeak's, in `:alerts` while Ratspeak Core serves: a
 * Ratspeak call that arrives meanwhile gets busy. From Android 12 the audio mode says so
 * (`MODE_IN_CALL`, screening, redirect) with no permission; before, the telephony call state does,
 * which also needs none.
 */
object RatspeakOtherCalls {
    private var started = false
    /** Removes the listener [start] registered, which it also keeps alive. */
    private var unregister: (() -> Unit)? = null

    fun start(context: Context, changed: (Boolean) -> Unit) {
        if (started) return
        started = true
        val app = context.applicationContext
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val audio = app.getSystemService(AudioManager::class.java) ?: return
            val executor = Executor { Handler(Looper.getMainLooper()).post(it) }
            val listener = AudioManager.OnModeChangedListener { mode -> changed(RatspeakCallPolicy.otherCall(mode)) }
            audio.addOnModeChangedListener(executor, listener)
            unregister = { audio.removeOnModeChangedListener(listener) }
            changed(RatspeakCallPolicy.otherCall(audio.mode))
        } else {
            val telephony = app.getSystemService(TelephonyManager::class.java) ?: return
            @Suppress("DEPRECATION")
            // On the main thread, whose looper it reports on.
            val listener = object : PhoneStateListener() {
                @Deprecated("Deprecated in Java")
                override fun onCallStateChanged(state: Int, phoneNumber: String?) {
                    changed(state != TelephonyManager.CALL_STATE_IDLE)
                }
            }
            @Suppress("DEPRECATION")
            telephony.listen(listener, PhoneStateListener.LISTEN_CALL_STATE)
            unregister = { telephony.listen(listener, PhoneStateListener.LISTEN_NONE) }
        }
    }

    /** Ends the listening, so the next [start] reports the current state to its client. */
    fun stop() {
        if (!started) return
        started = false
        unregister?.invoke()
        unregister = null
    }
}
