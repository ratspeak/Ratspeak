package org.ratspeak.android

import android.annotation.SuppressLint
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Binder
import android.os.IBinder
import android.os.Parcel
import org.json.JSONObject
import org.ratspeak.core.client.RatspeakCore

/**
 * Ratspeak's alerts while no Ratspeak window is on screen.
 * Ratspeak Core's service binds this, in `:alerts`, once its host
 * serves; it runs a messenger client of the host (`libratspeak_alerts.so`,
 * connected through [RatspeakHostClient]) that posts through
 * [RatspeakNotifications], so a tap opens [MainActivity] at its route.
 * A ringing call is a call notification that rings ([RatspeakCallNotifications]);
 * its Decline comes back here, and the phone's other calls make the line busy
 * ([RatspeakOtherCalls]). Binding starts nothing but this app's own client of
 * the signed network, and only an app holding Ratspeak's signature permission
 * may bind it (`org.ratspeak.permission.APPS`).
 */
class RatspeakAlertService : Service() {
    private val binder = object : Binder() {
        override fun onTransact(code: Int, data: Parcel, reply: Parcel?, flags: Int): Boolean {
            if (!RatspeakCore.callerTrusted(this@RatspeakAlertService)) throw SecurityException("untrusted caller")
            return super.onTransact(code, data, reply, flags)
        }
    }

    override fun onBind(intent: Intent?): IBinder {
        start(this)
        return binder
    }

    override fun onUnbind(intent: Intent?): Boolean {
        stop()
        return false
    }

    override fun onDestroy() {
        stop()
        super.onDestroy()
    }

    private external fun nativeStart(appVersion: String, dataDir: String)
    private external fun nativeStop()

    private fun start(context: Context) {
        synchronized(Companion) {
            if (started) return
            appContext = context.applicationContext
            RatspeakHostClient.attach(context.applicationContext)
            System.loadLibrary("ratspeak_alerts")
            // The window's `app_data_dir`, where its preferences.json lives.
            nativeStart(BuildConfig.VERSION_NAME, context.applicationContext.dataDir.absolutePath)
            started = true
            RatspeakOtherCalls.start(context) { active -> runCatching { nativeOtherCall(active) } }
        }
    }

    private fun stop() {
        synchronized(Companion) {
            if (!started) return
            started = false
            RatspeakOtherCalls.stop()
            nativeStop()
        }
        // No host is left to end a ringing call: its ring and notification end here.
        ringing?.let { id -> appContext?.let { RatspeakCallNotifications.stopRinging(it, id) } }
        ringing = null
        RatspeakCallRinger.stop()
    }

    companion object {
        // The Application, never an Activity: it outlives every window.
        @SuppressLint("StaticFieldLeak")
        @Volatile
        private var appContext: Context? = null
        private var started = false

        /** The ringing call's notification id, while it rings. */
        @Volatile private var ringing: Int? = null

        /** Rust logs the result: [RatspeakNotifications.SENT], or why nothing showed. */
        @JvmStatic
        fun post(payload: String): Int {
            val context = appContext ?: return RatspeakNotifications.DELIVERY_FAILED
            val kind = try {
                JSONObject(payload).let { it.optString("kind") to it }
            } catch (_: Exception) {
                return RatspeakNotifications.INVALID_PAYLOAD
            }
            val shown = when (kind.first) {
                "ring" -> RatspeakCallNotifications.ring(context, kind.second).also { rang ->
                    if (rang) ringing = kind.second.optInt("id")
                }
                "missed" -> RatspeakCallNotifications.missed(context, kind.second)
                else -> return RatspeakNotifications.show(context, payload)
            }
            return if (shown) RatspeakNotifications.SENT else RatspeakNotifications.DELIVERY_FAILED
        }

        @JvmStatic
        fun withdraw(id: Int) {
            val context = appContext ?: return
            if (ringing == id) {
                ringing = null
                RatspeakCallNotifications.stopRinging(context, id)
            } else {
                RatspeakNotifications.withdraw(context, id)
            }
        }

        /** The ringing call a window shows: its ring alone, with no notification over the window's call screen. */
        @JvmStatic
        fun ring(id: Int) {
            val context = appContext ?: return
            ringing = id
            RatspeakCallRinger.start(context)
        }

        /** A window shows the ringing call: its notification goes, its ring goes on. */
        @JvmStatic
        fun hide(id: Int) {
            val context = appContext ?: return
            if (ringing == id) RatspeakCallNotifications.hide(context, id)
        }

        @JvmStatic
        fun withdrawAll() {
            ringing = null
            RatspeakCallRinger.stop()
            appContext?.let { RatspeakNotifications.withdrawAll(it) }
        }

        /** The call notification's Decline ([RatspeakCallDeclineReceiver]). */
        fun decline(context: Context, link: String) {
            ringing?.let { RatspeakCallNotifications.stopRinging(context, it) }
            ringing = null
            if (started) runCatching { nativeDecline(link) }
        }

        /** A counted message alert swiped away ([RatspeakAlertDismissReceiver]). */
        fun dismissed(id: Int) {
            if (started) runCatching { nativeDismissed(id) }
        }

        @JvmStatic private external fun nativeDecline(link: String)
        @JvmStatic private external fun nativeDismissed(id: Int)
        @JvmStatic private external fun nativeOtherCall(active: Boolean)
    }
}
