package org.ratspeak.android

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * The call notification's Decline, in `:alerts`: the notification and its ring go at once, and the
 * host rejects the call while it still rings. Ratspeak's window stays closed.
 */
class RatspeakCallDeclineReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != RatspeakCallNotifications.ACTION_DECLINE) return
        val link = intent.getStringExtra(RatspeakCallNotifications.EXTRA_LINK) ?: return
        RatspeakCallRinger.stop()
        RatspeakAlertService.decline(context, link)
    }
}
