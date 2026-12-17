package org.ratspeak.android

import android.content.Intent
import android.os.Handler
import android.os.Looper
import java.lang.ref.WeakReference
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.ratspeak.core.client.RatspeakCore

/**
 * What the messenger's Rust asks of this window's process: Android's save
 * flow for a file it staged, Ratspeak Core's window, and Shut down's exit.
 */
object RatspeakMessengerBridge {
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var activity: WeakReference<MainActivity>? = null

    internal fun attach(activity: MainActivity) {
        this.activity = WeakReference(activity)
    }

    internal fun detach(activity: MainActivity) {
        if (this.activity?.get() === activity) this.activity = null
    }

    @JvmStatic
    fun saveStoredFile(
        privatePath: String,
        fileName: String,
        mimeType: String,
        preferPhotos: Boolean,
        requestId: String,
    ): Boolean = onMain { current ->
        current.onSaveStoredFile(privatePath, fileName, mimeType, preferPhotos, requestId)
    }

    /** Ratspeak Core's window, in its own app and task; routes go through the host. */
    @JvmStatic
    fun openNetworkApp(): Boolean = onMain { current ->
        if (!RatspeakHostClient.installed(current)) return@onMain false
        val intent = Intent(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .setComponent(RatspeakCore.window())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        current.startActivity(intent)
        true
    }

    /** Settings › Shut down, once Ratspeak Core has stopped: no task or process stays behind. */
    @JvmStatic
    fun shutDown() {
        main.post {
            activity?.get()?.finishAndRemoveTask()
            main.postDelayed({ android.os.Process.killProcess(android.os.Process.myPid()) }, 300L)
        }
    }

    private fun onMain(block: (MainActivity) -> Boolean): Boolean {
        val run = {
            val current = activity?.get()?.takeUnless { it.isDestroyed || it.isFinishing }
            try {
                current != null && block(current)
            } catch (_: Throwable) {
                false
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) return run()
        val latch = CountDownLatch(1)
        var result = false
        main.post {
            result = run()
            latch.countDown()
        }
        return try {
            latch.await(2, TimeUnit.SECONDS) && result
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            false
        }
    }
}
