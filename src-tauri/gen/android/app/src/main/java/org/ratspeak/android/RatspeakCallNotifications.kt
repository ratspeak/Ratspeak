package org.ratspeak.android

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import androidx.core.graphics.createBitmap
import androidx.core.graphics.drawable.IconCompat
import org.json.JSONObject

/**
 * Calls as notifications. `:alerts` rings a call with a call notification
 * (`CallStyle.forIncomingCall`) whose full-screen intent opens the window's call screen over the lock
 * screen, and which shows as the call pop-up while the phone is in use; it rings until answered, declined
 * or ended ([RatspeakCallRinger]), with a 65 s backstop. A window that shows the call takes the notification
 * away, never the ring. A call that rang out becomes one missed-call
 * notification with Call back and Message. [RatspeakCallService] posts the ongoing call's own.
 */
object RatspeakCallNotifications {
    internal const val ACTION_CALL = "org.ratspeak.android.CALL"
    internal const val EXTRA_LINK = "call_link"
    internal const val EXTRA_ANSWER = "call_answer"
    internal const val ACTION_DECLINE = "org.ratspeak.android.DECLINE_CALL"
    internal const val ACTION_HANG_UP = "org.ratspeak.android.HANG_UP_CALL"
    private const val FACE_PX = 96
    private val hashPattern = Regex("^[0-9a-f]{32}$")

    /** The three channels; Ratspeak 1.x's call channel goes. Idempotent. */
    fun ensureChannels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(RatspeakCallPolicy.LEGACY_CALL_CHANNEL) != null) {
            manager.deleteNotificationChannel(RatspeakCallPolicy.LEGACY_CALL_CHANNEL)
        }
        if (manager.getNotificationChannel(RatspeakCallPolicy.RINGING_CHANNEL) == null) {
            // Ratspeak plays the ring itself, so the channel is silent.
            manager.createNotificationChannel(
                NotificationChannel(RatspeakCallPolicy.RINGING_CHANNEL, "Calls", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "Incoming calls"
                    setSound(null, null)
                    enableVibration(false)
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                },
            )
        }
        if (manager.getNotificationChannel(RatspeakCallPolicy.ONGOING_CHANNEL) == null) {
            manager.createNotificationChannel(
                NotificationChannel(RatspeakCallPolicy.ONGOING_CHANNEL, "Ongoing call", NotificationManager.IMPORTANCE_LOW),
            )
        }
        if (manager.getNotificationChannel(RatspeakCallPolicy.MISSED_CHANNEL) == null) {
            manager.createNotificationChannel(
                NotificationChannel(RatspeakCallPolicy.MISSED_CHANNEL, "Missed calls", NotificationManager.IMPORTANCE_DEFAULT).apply {
                    description = "Calls you missed"
                },
            )
        }
    }

    /** The window's call screen for `link`: over the lock screen, answering it when `answer`. */
    internal fun callIntent(context: Context, link: String, answer: Boolean): Intent =
        RatspeakOwnIntents.alertOpen(context).apply {
            action = ACTION_CALL
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(EXTRA_LINK, link)
            putExtra(EXTRA_ANSWER, answer)
        }

    /** The call a call intent names, and whether it answers; null for any other intent. */
    internal fun callFromIntent(intent: Intent?): Pair<String, Boolean>? {
        if (intent?.action != ACTION_CALL) return null
        return try {
            val link = intent.getStringExtra(EXTRA_LINK)?.takeIf(hashPattern::matches) ?: return null
            link to intent.getBooleanExtra(EXTRA_ANSWER, false)
        } catch (_: Exception) {
            null
        }
    }

    private fun activity(context: Context, request: Int, intent: Intent): PendingIntent =
        PendingIntent.getActivity(context, request, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    /** The caller as the system draws them: their name, and the page's identicon unless hidden. */
    internal fun person(name: String?, address: String?): Person {
        val builder = Person.Builder().setName(RatspeakCallPolicy.callerName(name)).setImportant(true)
        if (!name.isNullOrBlank() && address != null && hashPattern.matches(address)) {
            builder.setIcon(IconCompat.createWithBitmap(face(address)))
        }
        return builder.build()
    }

    /** The identicon, as a circle. */
    private fun face(address: String): Bitmap {
        val grid = RatspeakCallPolicy.identicon(address)
        val bitmap = createBitmap(FACE_PX, FACE_PX)
        val canvas = Canvas(bitmap)
        val clip = Path().apply { addCircle(FACE_PX / 2f, FACE_PX / 2f, FACE_PX / 2f, Path.Direction.CW) }
        canvas.clipPath(clip)
        val paint = Paint()
        val cell = FACE_PX / 8f
        for (y in 0 until 8) for (x in 0 until 8) {
            paint.color = grid[y * 8 + x]
            canvas.drawRect(x * cell, y * cell, (x + 1) * cell, (y + 1) * cell, paint)
        }
        return bitmap
    }

    private fun permitted(context: Context): Boolean =
        (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED) &&
            NotificationManagerCompat.from(context).areNotificationsEnabled()

    /**
     * A ringing call, from `:alerts`'s payload (`ring_payload`): `id`, `link_id`, `from`, `name` (empty with
     * Hide callers). Decline is a broadcast into `:alerts`; Answer and the full-screen intent open the
     * window's call screen directly, never through a trampoline.
     */
    @SuppressLint("MissingPermission")
    fun ring(context: Context, payload: JSONObject): Boolean {
        val id = payload.optInt("id", 0)
        val link = payload.optString("link_id").takeIf(hashPattern::matches) ?: return false
        val from = payload.optString("from")
        val name = payload.optString("name").take(64)
        if (!permitted(context)) return false
        ensureChannels(context)
        val decline = PendingIntent.getBroadcast(
            context, id,
            Intent(context, RatspeakCallDeclineReceiver::class.java).setAction(ACTION_DECLINE).putExtra(EXTRA_LINK, link),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val answer = activity(context, id + 1, callIntent(context, link, answer = true))
        val screen = activity(context, id, callIntent(context, link, answer = false))
        val notification = NotificationCompat.Builder(context, RatspeakCallPolicy.RINGING_CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentText(RatspeakCallPolicy.INCOMING)
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(person(name, from), decline, answer))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setTimeoutAfter(RatspeakCallPolicy.RING_TIMEOUT_MS)
            .setContentIntent(screen)
            .setFullScreenIntent(screen, true)
            .build()
        return try {
            NotificationManagerCompat.from(context).notify(id, notification)
            RatspeakCallRinger.start(context)
            true
        } catch (_: Exception) {
            false
        }
    }

    /** A window shows the ringing call: the notification goes, the ring goes on. */
    fun hide(context: Context, id: Int) {
        runCatching { NotificationManagerCompat.from(context).cancel(id) }
    }

    /** The call stopped ringing: its notification and its ring go. */
    fun stopRinging(context: Context, id: Int) {
        RatspeakCallRinger.stop()
        runCatching { NotificationManagerCompat.from(context).cancel(id) }
    }

    /**
     * A call that rang out: one notification, the caller's name over "Missed call", with Call back and
     * Message; a tap opens the conversation, or Calls without one.
     */
    @SuppressLint("MissingPermission")
    fun missed(context: Context, payload: JSONObject): Boolean {
        val id = payload.optInt("id", 0)
        val from = payload.optString("from").takeIf(hashPattern::matches) ?: return false
        if (!permitted(context)) return false
        ensureChannels(context)
        RatspeakCallRinger.stop()
        val open = { route: String, request: Int ->
            activity(context, request, RatspeakNotifications.notificationIntent(context, route))
        }
        val notification = NotificationCompat.Builder(context, RatspeakCallPolicy.MISSED_CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(payload.optString("title").ifBlank { RatspeakCallPolicy.missedTitle(null) }.take(512))
            .setContentText(RatspeakCallPolicy.MISSED)
            .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setContentIntent(open("missed:$from", id))
            .addAction(0, "Call back", open("callback:$from", id + 1))
            .addAction(0, "Message", open("lxmf:$from", id + 2))
            .build()
        return try {
            NotificationManagerCompat.from(context).notify(id, notification)
            true
        } catch (_: Exception) {
            false
        }
    }

    /**
     * The ongoing call's notification, first in the shade: the caller, the running timer from `since`
     * (or "Calling…" before an answer, "Connecting…" once answered here), and Hang up. A tap returns to
     * the call screen.
     */
    fun ongoing(context: Context, call: RatspeakCallService.Call?): Notification {
        val link = call?.link
        val since = call?.since
        ensureChannels(context)
        val hangUp = PendingIntent.getBroadcast(
            context, 7,
            Intent(context, RatspeakCallHangUpReceiver::class.java).setAction(ACTION_HANG_UP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val open = if (link != null && hashPattern.matches(link)) {
            activity(context, 7, callIntent(context, link, answer = false))
        } else {
            activity(context, 7, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        }
        val builder = NotificationCompat.Builder(context, RatspeakCallPolicy.ONGOING_CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setStyle(NotificationCompat.CallStyle.forOngoingCall(person(call?.name, call?.address), hangUp))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(open)
        if (since != null) {
            builder.setWhen(since).setShowWhen(true).setUsesChronometer(true)
        } else {
            builder.setContentText(if (call?.incoming == true) RatspeakCallPolicy.CONNECTING else RatspeakCallPolicy.CALLING)
        }
        return builder.build()
    }
}
