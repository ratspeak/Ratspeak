package org.ratspeak.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RatspeakNotificationsPolicyTest {
    private val hash = "ab".repeat(16)

    @Test fun routesUseCanonicalProtocolIdentifiers() {
        assertTrue(RatspeakNotifications.validRoute("lxmf:$hash"))
        assertTrue(RatspeakNotifications.validRoute("lxst:$hash"))
        assertTrue(RatspeakNotifications.validRoute("lrgp:0123456789abcdef"))
        assertFalse(RatspeakNotifications.validRoute("lxmf:${hash.uppercase()}"))
        assertFalse(RatspeakNotifications.validRoute("lrgp:game-7"))
        assertFalse(RatspeakNotifications.validRoute("https://example.invalid"))
        assertFalse(RatspeakNotifications.validRoute("lxmf:$hash:extra"))
        assertTrue(RatspeakNotifications.validRoute("lxmf:$hash:${"0a".repeat(32)}"))
        assertTrue(RatspeakNotifications.validRoute("lxmf:$hash:${"0a".repeat(64)}"))
        assertFalse(RatspeakNotifications.validRoute("lxmf:$hash:${"0a".repeat(65)}"))
        assertFalse(RatspeakNotifications.validRoute("lxmf:$hash:0"))
        assertFalse(RatspeakNotifications.validRoute("lxmf:$hash:"))
        assertFalse(RatspeakNotifications.validRoute("lxst:$hash:${"0a".repeat(32)}"))
        assertTrue(RatspeakNotifications.validRoute("missed:$hash"))
        assertFalse(RatspeakNotifications.validRoute("missed:$hash:${"0a".repeat(32)}"))
        assertFalse(RatspeakNotifications.validRoute("missed:${hash.uppercase()}"))
        // The call notification's Answer, and a missed call's Call back.
        assertTrue(RatspeakNotifications.validRoute("answer:$hash"))
        assertTrue(RatspeakNotifications.validRoute("callback:$hash"))
        assertFalse(RatspeakNotifications.validRoute("answer:${hash.uppercase()}"))
        assertFalse(RatspeakNotifications.validRoute("callback:$hash:${"0a".repeat(32)}"))
        // Counted messages from more than one conversation open the list; no other view.
        assertTrue(RatspeakNotifications.validRoute("view:messages"))
        assertFalse(RatspeakNotifications.validRoute("view:settings"))
    }

    @Test fun aNewMessageAlertsAgainUnderItsIdAndAnUpdateStaysQuiet() {
        // Counted alerts keep one id, so Android's alert-once would silence every message after the first.
        fun post(alert: Boolean) = RatspeakNotifications.Payload(
            "Ratspeak", "2 new messages received.", "lxmf:$hash", 1_234, "ratspeak_messages",
            counted = true, alert = alert,
        )
        assertFalse(RatspeakNotifications.onlyAlertOnce(post(alert = true)))
        assertTrue(RatspeakNotifications.onlyAlertOnce(post(alert = false)))
    }

    @Test fun channelRoutesRejectInvalidUtf8ControlsWhitespaceAndOversizeRooms() {
        assertTrue(RatspeakNotifications.validRoute("channels:$hash:6669656c6420636166c3a9"))
        for (room in listOf("ff", "0", "0a", "7f", "2061", "6120", "efbbbf61", "61efbbbf", "61".repeat(257))) {
            assertFalse(room, RatspeakNotifications.validRoute("channels:$hash:$room"))
        }
        assertTrue(RatspeakNotifications.validRoute("channels:$hash:${"61".repeat(256)}"))
        assertTrue(RatspeakNotifications.validRoute("channels:$hash:c28561"))
    }
}
