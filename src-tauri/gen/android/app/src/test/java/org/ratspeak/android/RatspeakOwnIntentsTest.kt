package org.ratspeak.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RatspeakOwnIntentsTest {
    @Test fun onlyTheUnexportedAliasCarriesAnAlert() {
        assertTrue(RatspeakOwnIntents.isAlertOpen("org.ratspeak.android.RatspeakAlertOpen"))
        // Another app can name the exported window, never the alias.
        assertFalse(RatspeakOwnIntents.isAlertOpen("org.ratspeak.android.MainActivity"))
        assertFalse(RatspeakOwnIntents.isAlertOpen("org.ratspeak.android.ShareTargetActivity"))
        assertFalse(RatspeakOwnIntents.isAlertOpen(null))
    }

    @Test fun sharesForwardOnlyTheirOwnActionsAndExtras() {
        for (action in listOf(
            "android.intent.action.SEND",
            "android.intent.action.SEND_MULTIPLE",
            "android.intent.action.VIEW",
            "org.chromium.arc.intent.action.VIEW",
        )) assertTrue(action, RatspeakOwnIntents.forwardsAction(action))
        for (action in listOf(
            "org.ratspeak.android.OPEN_NOTIFICATION",
            "org.ratspeak.android.CALL",
            "android.intent.action.MAIN",
            null,
        )) assertFalse("$action", RatspeakOwnIntents.forwardsAction(action))
        for (key in listOf(
            "android.intent.extra.TEXT",
            "android.intent.extra.SUBJECT",
            "android.intent.extra.HTML_TEXT",
            "android.intent.extra.STREAM",
        )) assertTrue(key, RatspeakOwnIntents.forwardsExtra(key))
        for (key in listOf("notification_route", "call_link", "call_answer", "navigate_to", "dest_hash")) {
            assertFalse(key, RatspeakOwnIntents.forwardsExtra(key))
        }
    }
}
