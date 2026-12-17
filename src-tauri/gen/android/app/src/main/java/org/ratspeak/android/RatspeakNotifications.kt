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
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.util.concurrent.atomic.AtomicInteger

/**
 * The messenger's alerts and their taps. `:alerts` posts them
 * ([RatspeakAlertService]); a tap always opens [MainActivity] at its route.
 * Channels keep Ratspeak 1.x's ids, so a user's channel settings survive.
 */
object RatspeakNotifications {
    const val MSG_CHANNEL_ID = "ratspeak_messages"
    // Ratspeak 1.x's network service ran in this package; Ratspeak Core's now posts its card.
    internal const val LEGACY_SERVICE_CHANNEL = "ratspeak_service"
    internal const val ACTION_OPEN = "org.ratspeak.android.OPEN_NOTIFICATION"
    internal const val ROUTE_EXTRA = "notification_route"
    internal const val ACTION_DISMISSED = "org.ratspeak.android.ALERT_DISMISSED"
    internal const val EXTRA_ID = "alert_id"
    internal const val SENT = 0
    internal const val PERMISSION_DENIED = 1
    internal const val INVALID_PAYLOAD = 2
    internal const val DELIVERY_FAILED = 3
    private const val MAX_PAYLOAD_CHARS = 16 * 1024
    private val generatedId = AtomicInteger(5_000_000)
    private val hashPattern = Regex("^[0-9a-f]{32}$")
    private val sessionPattern = Regex("^[0-9a-f]{16}$")
    private val threadPattern = Regex("^(?:[0-9a-f]{2}){1,64}$")
    private val roomPattern = Regex("^(?:[0-9a-f]{2}){1,256}$")
    private val alertChannels = setOf(
        MSG_CHANNEL_ID,
        RatspeakCallPolicy.RINGING_CHANNEL,
        RatspeakCallPolicy.MISSED_CHANNEL,
        RatspeakCallPolicy.LEGACY_CALL_CHANNEL,
    )
    // Without a group of its own Android files an alert under the call's card.
    private const val ALERT_GROUP = "ratspeak_alerts"

    @JvmStatic
    fun show(context: Context, serialized: String): Int =
        deliver(context.applicationContext, serialized, AndroidDelivery)

    /** Cancels one alert: a call's ringing ended. */
    @JvmStatic
    fun withdraw(context: Context, id: Int): Int = try {
        context.applicationContext.getSystemService(NotificationManager::class.java).cancel(id)
        SENT
    } catch (_: Exception) {
        DELIVERY_FAILED
    }

    /** Cancels the message, ringing and missed call alerts still shown; an ongoing call's card stays. */
    @JvmStatic
    fun withdrawAll(context: Context): Int = try {
        val manager = context.applicationContext.getSystemService(NotificationManager::class.java)
        for (shown in manager.activeNotifications) {
            if (shown.notification.channelId in alertChannels) manager.cancel(shown.tag, shown.id)
        }
        SENT
    } catch (_: Exception) {
        DELIVERY_FAILED
    }

    internal data class Payload(
        val title: String,
        val body: String,
        val route: String?,
        val id: Int?,
        val channel: String,
        /** A counted message alert: a swipe starts its count over. */
        val counted: Boolean = false,
        /** A new message, game move or channel post: it sounds, though it replaces its id's alert. */
        val alert: Boolean = false,
    )

    /** Only an update that adds nothing new (a recount, a repost, a refresh) stays quiet. */
    internal fun onlyAlertOnce(payload: Payload): Boolean = !payload.alert

    internal interface Delivery {
        fun permitted(context: Context): Boolean
        fun post(context: Context, id: Int, notification: Notification)
    }

    private object AndroidDelivery : Delivery {
        override fun permitted(context: Context): Boolean =
            (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED) &&
                NotificationManagerCompat.from(context).areNotificationsEnabled()

        @SuppressLint("MissingPermission")
        override fun post(context: Context, id: Int, notification: Notification) {
            // deliver checks runtime permission first. Revocation between this
            // check and Binder delivery is handled by its SecurityException path.
            NotificationManagerCompat.from(context).notify(id, notification)
        }
    }

    internal fun deliver(context: Context, serialized: String, delivery: Delivery): Int {
        val payload = parsePayload(serialized) ?: return INVALID_PAYLOAD
        return try {
            if (!delivery.permitted(context)) return PERMISSION_DENIED
            ensureChannel(context)
            val id = payload.id ?: generatedId.getAndUpdate { current ->
                if (current == Int.MAX_VALUE) 5_000_000 else current + 1
            }
            val intent = notificationIntent(context, payload.route)
            val pendingIntent = PendingIntent.getActivity(
                context, id, intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val builder = NotificationCompat.Builder(context, payload.channel)
                .setContentTitle(payload.title)
                .setContentText(payload.body)
                .setAutoCancel(true)
                .setOngoing(false)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setDefaults(Notification.DEFAULT_ALL)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setOnlyAlertOnce(onlyAlertOnce(payload))
                .setSmallIcon(R.drawable.ic_notification)
                .setContentIntent(pendingIntent)
            builder.setGroup(payload.route ?: ALERT_GROUP)
            if (payload.counted) {
                builder.setDeleteIntent(
                    PendingIntent.getBroadcast(
                        context, id,
                        Intent(context, RatspeakAlertDismissReceiver::class.java)
                            .setAction(ACTION_DISMISSED).putExtra(EXTRA_ID, id),
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                    ),
                )
            }
            delivery.post(context, id, builder.build())
            SENT
        } catch (_: SecurityException) {
            PERMISSION_DENIED
        } catch (_: Exception) {
            // Rust logs only the stable result code, never title/body/route.
            DELIVERY_FAILED
        }
    }

    private fun ensureChannel(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(LEGACY_SERVICE_CHANNEL) != null) {
            manager.deleteNotificationChannel(LEGACY_SERVICE_CHANNEL)
        }
        if (manager.getNotificationChannel(MSG_CHANNEL_ID) != null) return
        manager.createNotificationChannel(
            NotificationChannel(MSG_CHANNEL_ID, "Messages", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "New message notifications"
            },
        )
    }

    internal fun notificationIntent(context: Context, route: String?): Intent {
        require(route == null || validRoute(route))
        return RatspeakOwnIntents.alertOpen(context).apply {
            action = ACTION_OPEN
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or
                Intent.FLAG_ACTIVITY_SINGLE_TOP
            if (route != null) putExtra(ROUTE_EXTRA, route)
        }
    }

    internal fun routeFromIntent(intent: Intent?): String? {
        if (intent?.action != ACTION_OPEN) return null
        return try {
            intent.getStringExtra(ROUTE_EXTRA)?.takeIf(::validRoute)
        } catch (_: Exception) {
            null
        }
    }

    internal fun parsePayload(serialized: String): Payload? {
        if (serialized.length > MAX_PAYLOAD_CHARS) return null
        return try {
            val json = JSONObject(serialized)
            val title = json.opt("title") as? String ?: return null
            val body = json.opt("body") as? String ?: return null
            val channel = json.opt("channel") as? String ?: return null
            if (title.codePointCount(0, title.length) > 512 ||
                body.codePointCount(0, body.length) > 2048 ||
                channel != MSG_CHANNEL_ID
            ) return null
            val route = if (json.isNull("route")) null else json.opt("route") as? String ?: return null
            if (route != null && !validRoute(route)) return null
            val id = if (json.isNull("id")) null else json.opt("id") as? Int ?: return null
            Payload(
                title, body, route, id, channel,
                counted = json.optBoolean("counted") && id != null,
                alert = json.optBoolean("alert"),
            )
        } catch (_: Exception) {
            null
        }
    }

    internal fun validRoute(route: String): Boolean {
        if (route.length > 554) return false
        val kind = route.substringBefore(':', "")
        val value = route.substringAfter(':', "")
        return when (kind) {
            "lxmf" -> hashPattern.matches(value.substringBefore(':')) &&
                (!value.contains(':') || threadPattern.matches(value.substringAfter(':')))
            "lxst" -> hashPattern.matches(value)
            // The call notification's Answer, on the window's call screen.
            "answer" -> hashPattern.matches(value)
            // A call that rang out: the caller's conversation, else call history; Call back calls them.
            "missed", "callback" -> hashPattern.matches(value)
            // Counted messages from more than one conversation: the list of them.
            "view" -> value == "messages"
            "lrgp" -> sessionPattern.matches(value)
            "channels" -> {
                val hub = value.substringBefore(':', "")
                val encoded = value.substringAfter(':', "")
                if (!hashPattern.matches(hub) || !roomPattern.matches(encoded)) return false
                val bytes = ByteArray(encoded.length / 2) { index ->
                    encoded.substring(index * 2, index * 2 + 2).toInt(16).toByte()
                }
                val room = try {
                    Charsets.UTF_8.newDecoder()
                        .onMalformedInput(CodingErrorAction.REPORT)
                        .onUnmappableCharacter(CodingErrorAction.REPORT)
                        .decode(ByteBuffer.wrap(bytes)).toString()
                } catch (_: Exception) {
                    return false
                }
                room.isNotEmpty() && room == room.trim(::isRouteWhitespace) &&
                    room.none { it.code <= 0x1f || it.code == 0x7f }
            }
            else -> false
        }
    }

    // Keep routing identical to the frontend's ECMAScript String.trim rather
    // than Java/Kotlin's different Unicode whitespace definitions.
    private fun isRouteWhitespace(character: Char): Boolean = when (character.code) {
        in 0x09..0x0d, 0x20, 0xa0, 0x1680, in 0x2000..0x200a,
        0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff -> true
        else -> false
    }
}
