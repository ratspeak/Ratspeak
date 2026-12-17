package org.ratspeak.android

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** A counted message alert swiped away, in `:alerts`: the messages it counted were seen. */
class RatspeakAlertDismissReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != RatspeakNotifications.ACTION_DISMISSED) return
        val id = intent.getIntExtra(RatspeakNotifications.EXTRA_ID, Int.MIN_VALUE)
        if (id != Int.MIN_VALUE) RatspeakAlertService.dismissed(id)
    }
}
