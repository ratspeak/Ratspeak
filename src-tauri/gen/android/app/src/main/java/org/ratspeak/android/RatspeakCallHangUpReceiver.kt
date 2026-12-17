package org.ratspeak.android

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** The ongoing call notification's Hang up, in the window's process, where the call's link is. */
class RatspeakCallHangUpReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != RatspeakCallNotifications.ACTION_HANG_UP) return
        RatspeakCallService.hangUp()
    }
}
