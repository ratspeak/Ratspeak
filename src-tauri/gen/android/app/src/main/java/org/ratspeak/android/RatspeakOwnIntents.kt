package org.ratspeak.android

import android.content.Context
import android.content.Intent

/**
 * What reaches the window from outside Ratspeak, and what only Ratspeak's own alerts may send. A tap,
 * Answer or full-screen intent opens [MainActivity] through [ALERT_OPEN], an alias no other app can
 * start, so only this app's own PendingIntents can open a call, answer one or follow a route; the
 * exported window ignores those actions otherwise. Shares and links arrive through
 * [ShareTargetActivity], which forwards only what a share or a link carries.
 */
object RatspeakOwnIntents {
    /** `<activity-alias android:exported="false">` for [MainActivity]. */
    internal const val ALERT_OPEN = "org.ratspeak.android.RatspeakAlertOpen"

    private val shareActions = setOf(
        Intent.ACTION_SEND,
        Intent.ACTION_SEND_MULTIPLE,
        Intent.ACTION_VIEW,
        "org.chromium.arc.intent.action.VIEW",
    )
    private val shareExtras = setOf(
        Intent.EXTRA_TEXT,
        Intent.EXTRA_SUBJECT,
        Intent.EXTRA_HTML_TEXT,
        Intent.EXTRA_STREAM,
    )

    /** The window, as this app's own alerts open it. */
    internal fun alertOpen(context: Context): Intent = Intent().setClassName(context, ALERT_OPEN)

    /** Whether `intent` came through [ALERT_OPEN], which only this app can name. */
    internal fun fromOwnAlert(intent: Intent?): Boolean = isAlertOpen(intent?.component?.className)

    internal fun isAlertOpen(component: String?): Boolean = component == ALERT_OPEN

    internal fun forwardsAction(action: String?): Boolean = action in shareActions

    internal fun forwardsExtra(key: String): Boolean = key in shareExtras
}
