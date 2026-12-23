package org.ratspeak.android

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.net.toUri

/**
 * What Ratspeak's window asks of Android itself: whether it is seen,
 * notification permission and the system settings screens.
 */
@SuppressLint("StaticFieldLeak") // The application context only.
object RatspeakUiBridge {
    @Volatile private var context: Context? = null
    @Volatile private var windowGone = false
    private val main = Handler(Looper.getMainLooper())

    @JvmStatic
    fun initialize(context: Context) {
        this.context = context.applicationContext
        windowGone = false
    }

    /**
     * The window is on screen from its activity's onStart to its onStop; a
     * dialog over it pauses it but leaves it seen. Tells the shell (its host link).
     */
    @JvmStatic
    fun windowStarted() {
        runCatching { nativeWindowVisible(true) }
    }

    @JvmStatic
    fun windowStopped() {
        runCatching { nativeWindowVisible(false) }
    }

    /** A file picker or camera this window opens is not leaving the app, for the lock's sake. */
    @JvmStatic
    fun windowPicking(picking: Boolean) {
        runCatching { nativePicking(picking) }
    }

    @JvmStatic
    private external fun nativeWindowVisible(visible: Boolean)

    @JvmStatic
    private external fun nativePicking(picking: Boolean)

    /**
     * The process ends with its window, on the main thread after the
     * activity's teardown: left to the runtime, the last window's close exits
     * from its own thread and its exit handlers abort under the VM's live
     * threads. A call keeps it, from its ring or dial, until nothing of it is
     * left ([callEnded]): phones never end a call for the window.
     */
    @JvmStatic
    fun windowDestroyed(activity: Activity) {
        if (activity.isChangingConfigurations) return
        windowGone = true
        if (!keepsProcess()) Process.killProcess(Process.myPid())
    }

    /** Part of a call went; a window swiped away during it is gone now too, once all of it has. */
    internal fun callEnded() {
        main.post { if (windowGone && !keepsProcess()) Process.killProcess(Process.myPid()) }
    }

    private fun keepsProcess(): Boolean = RatspeakCallPolicy.keepsProcess(
        hostCall = RatspeakCallService.hostHasCall(),
        pageCall = RatspeakCallService.pageHasCall(),
        callService = RatspeakCallService.serviceRunning(),
        callAudio = RatspeakAudioDevice.callOpen(),
    )

    @JvmStatic
    fun notificationAuthorizationStatus(): String {
        val context = context ?: return "unavailable"
        val permissionRequired = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
        val permissionGranted = !permissionRequired || ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.POST_NOTIFICATIONS,
        ) == PackageManager.PERMISSION_GRANTED
        val manager = context.getSystemService(NotificationManager::class.java)
        val channelEnabled = manager?.getNotificationChannel(RatspeakNotifications.MSG_CHANNEL_ID)?.importance !=
            NotificationManager.IMPORTANCE_NONE
        return RatspeakWindowPolicy.notificationAuthorizationState(
            permissionRequired,
            permissionGranted,
            NotificationManagerCompat.from(context).areNotificationsEnabled(),
            channelEnabled,
        )
    }

    @JvmStatic
    fun openNotificationSettings(): Boolean {
        val context = context ?: return false
        return startSettings(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName),
        ) || openAppPermissionSettings()
    }

    /** The only grant path once Android stops showing the permission prompt. */
    @JvmStatic
    fun openAppPermissionSettings(): Boolean {
        val context = context ?: return false
        return startSettings(
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = "package:${context.packageName}".toUri()
            },
        )
    }

    private fun startSettings(intent: Intent): Boolean {
        val context = context ?: return false
        return try {
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        } catch (_: Throwable) {
            false
        }
    }
}
