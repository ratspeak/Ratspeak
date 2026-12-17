package org.ratspeak.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RatspeakCallPolicyTest {
    private val quiet = RatspeakCallPolicy.Ring(tone = false, vibrate = false)

    @Test fun aCallRingsAsThePhoneIsSetAndDoNotDisturbAllows() {
        val all = RatspeakCallPolicy.FILTER_ALL
        val priority = RatspeakCallPolicy.FILTER_PRIORITY
        val normal = RatspeakCallPolicy.RINGER_NORMAL
        assertEquals(RatspeakCallPolicy.Ring(tone = true, vibrate = false), RatspeakCallPolicy.ring(normal, all, false, false))
        assertEquals(RatspeakCallPolicy.Ring(tone = true, vibrate = true), RatspeakCallPolicy.ring(normal, all, false, true))
        assertEquals(RatspeakCallPolicy.Ring(tone = false, vibrate = true),
            RatspeakCallPolicy.ring(RatspeakCallPolicy.RINGER_VIBRATE, all, false, false))
        assertEquals(quiet, RatspeakCallPolicy.ring(RatspeakCallPolicy.RINGER_SILENT, all, true, true))
        // Do Not Disturb: only calls from anyone get through; alarms only and total silence never.
        assertEquals(quiet, RatspeakCallPolicy.ring(normal, priority, false, true))
        assertEquals(RatspeakCallPolicy.Ring(tone = true, vibrate = false), RatspeakCallPolicy.ring(normal, priority, true, false))
        assertEquals(quiet, RatspeakCallPolicy.ring(normal, 3, true, true))
        assertEquals(quiet, RatspeakCallPolicy.ring(normal, 4, true, true))
    }

    @Test fun theCopyNamesTheCallerUnlessHidden() {
        assertEquals("Jo Lindqvist", RatspeakCallPolicy.callerName(" Jo Lindqvist "))
        assertEquals("Ratspeak call", RatspeakCallPolicy.callerName(""))
        assertEquals("Ratspeak call", RatspeakCallPolicy.callerName(null))
        assertEquals("Jo Lindqvist", RatspeakCallPolicy.missedTitle("Jo Lindqvist"))
        assertEquals("Ratspeak", RatspeakCallPolicy.missedTitle(""))
        assertEquals("Incoming call", RatspeakCallPolicy.INCOMING)
        assertEquals("Missed call", RatspeakCallPolicy.MISSED)
        assertEquals("ratspeak_calls_ringing", RatspeakCallPolicy.RINGING_CHANNEL)
        assertEquals(65_000L, RatspeakCallPolicy.RING_TIMEOUT_MS)
    }

    @Test fun settingsAsksForTheLockScreenRingOnlyWhereAndWhileAndroidWithholdsIt() {
        assertTrue(RatspeakCallPolicy.asksForFullScreen(34, allowed = false, dismissed = false))
        assertFalse(RatspeakCallPolicy.asksForFullScreen(34, allowed = true, dismissed = false))
        assertFalse(RatspeakCallPolicy.asksForFullScreen(34, allowed = false, dismissed = true))
        assertFalse(RatspeakCallPolicy.asksForFullScreen(33, allowed = false, dismissed = false))
    }

    @Test fun onlyAPhoneCallsModesMakeTheLineBusy() {
        assertTrue(RatspeakCallPolicy.otherCall(2))
        assertTrue(RatspeakCallPolicy.otherCall(4))
        assertTrue(RatspeakCallPolicy.otherCall(5))
        assertFalse(RatspeakCallPolicy.otherCall(0), "normal")
        assertFalse(RatspeakCallPolicy.otherCall(1), "ringtone")
        assertFalse(RatspeakCallPolicy.otherCall(3), "Ratspeak's own call")
    }

    @Test fun theFaceIsThePagesIdenticon() {
        assertEquals(0xFFFF0000.toInt(), RatspeakCallPolicy.hsl(0.0, 1.0, 0.5))
        assertEquals(0xFF008000.toInt(), RatspeakCallPolicy.hsl(120.0, 1.0, 0.251))
        assertEquals(0xFFFFFFFF.toInt(), RatspeakCallPolicy.hsl(212.0, 0.4, 1.0))
        // From ui_kit.js's blockies under Node: primary, background, spot, then the grid of 0/1/2.
        val cases = listOf(
            Triple("f19a07c3d84e2b6a7c51e09d3a6b4f28",
                listOf(Triple(354.0, 74.22463476657867, 73.72287213802338), Triple(212.0, 41.32882993668318, 59.491012583021075),
                    Triple(136.0, 97.64809097163379, 50.881999323610216)),
                "12000021,00111100,00122100,01000010,00011000,00122100,00022000,02000020"),
            Triple("2b9f40e6c1a83d75f0e29b4c6a1d8e03",
                listOf(Triple(161.0, 92.2049932461232, 64.96572004398331), Triple(53.0, 56.24610706232488, 36.261366959661245),
                    Triple(305.0, 69.81121397577226, 69.54402007395402)),
                "02000020,01111110,11100111,01200210,11000011,11011011,01122110,01200210"),
        )
        for ((seed, colours, rows) in cases) {
            val (primary, background, spot) = colours.map { (h, s, l) -> RatspeakCallPolicy.hsl(h, s / 100, l / 100) }
            val expected = rows.split(',').joinToString("").map {
                when (it) { '0' -> background; '1' -> primary; else -> spot }
            }
            assertEquals(seed, expected, RatspeakCallPolicy.identicon(seed).toList())
        }
    }

    private val earpiece = RatspeakCallPolicy.Endpoint("e0", RatspeakCallPolicy.ENDPOINT_EARPIECE, "Earpiece")
    private val speaker = RatspeakCallPolicy.Endpoint("s0", RatspeakCallPolicy.ENDPOINT_SPEAKER, "Speaker")
    private val buds = RatspeakCallPolicy.Endpoint("b1d5", RatspeakCallPolicy.ENDPOINT_BLUETOOTH, " Pixel Buds ")
    private val wired = RatspeakCallPolicy.Endpoint("a1", RatspeakCallPolicy.ENDPOINT_WIRED_HEADSET, "Wired headset")

    @Test fun telecomsEndpointsListAsThePagesOutputs() {
        assertEquals(RatspeakWindowPolicy.CallOutput("receiver", "receiver", "Phone"), RatspeakCallPolicy.endpointOutput(earpiece))
        assertEquals(RatspeakWindowPolicy.CallOutput("speaker", "speaker", "Speaker"), RatspeakCallPolicy.endpointOutput(speaker))
        assertEquals(RatspeakWindowPolicy.CallOutput("ep-b1d5", "bluetooth", "Pixel Buds"), RatspeakCallPolicy.endpointOutput(buds))
        assertEquals(RatspeakWindowPolicy.CallOutput("ep-a1", "headphones", "Headphones"), RatspeakCallPolicy.endpointOutput(wired))
        assertEquals("other", RatspeakCallPolicy.endpointOutput(RatspeakCallPolicy.Endpoint("c", 5, "")).kind)
        assertEquals("Bluetooth", RatspeakCallPolicy.endpointOutput(buds.copy(name = "")).name)
        assertEquals(
            "{\"outputs\":[{\"id\":\"receiver\",\"kind\":\"receiver\",\"name\":\"Phone\"}," +
                "{\"id\":\"speaker\",\"kind\":\"speaker\",\"name\":\"Speaker\"}," +
                "{\"id\":\"ep-b1d5\",\"kind\":\"bluetooth\",\"name\":\"Pixel Buds\"}],\"current\":\"ep-b1d5\"}",
            RatspeakCallPolicy.endpointsJson(listOf(earpiece, speaker, buds), buds),
        )
        assertEquals("{\"outputs\":[]}", RatspeakCallPolicy.endpointsJson(emptyList(), null))
    }

    @Test fun aRouteRoleNamesOneOfTelecomsEndpoints() {
        val phone = listOf(earpiece, speaker)
        val withBuds = listOf(earpiece, speaker, buds)
        assertEquals(speaker, RatspeakCallPolicy.endpointFor("speaker", phone, earpiece))
        assertEquals(earpiece, RatspeakCallPolicy.endpointFor("earpiece", phone, speaker))
        // The default call route: Bluetooth wins over the earpiece, then a wired headset; the phone's own earpiece only asked.
        assertEquals(buds, RatspeakCallPolicy.endpointFor("earpiece", withBuds, earpiece))
        assertEquals(wired, RatspeakCallPolicy.endpointFor("earpiece", listOf(speaker, wired), speaker))
        assertEquals(earpiece, RatspeakCallPolicy.endpointFor("receiver", withBuds, buds))
        assertEquals(buds, RatspeakCallPolicy.endpointFor("ep-b1d5", withBuds, earpiece))
        assertEquals(wired, RatspeakCallPolicy.endpointFor("ep-a1", listOf(earpiece, wired, buds), earpiece))
        // A headset in use stays the default.
        val both = listOf(earpiece, wired, buds)
        assertEquals(wired, RatspeakCallPolicy.endpointFor("earpiece", both, wired))
        // An id Telecom does not list, or a role it cannot meet, is the default.
        assertEquals(buds, RatspeakCallPolicy.endpointFor("ep-gone", withBuds, earpiece))
        assertEquals(earpiece, RatspeakCallPolicy.endpointFor("ep-gone", phone, earpiece))
        assertEquals(wired, RatspeakCallPolicy.endpointFor("receiver", listOf(speaker, wired), wired))
        assertEquals(null, RatspeakCallPolicy.endpointFor("speaker", emptyList(), null))
    }

    @Test fun aRoleIsAskedOncePerChangeAndWaitsForTelecomsEndpoints() {
        val route = RatspeakCallPolicy.Route()
        // Primed at the dial, before Telecom's call exists.
        assertEquals(null, route.want("speaker"))
        assertEquals(null, route.endpoints(listOf(earpiece, speaker)))
        assertEquals(null, route.onEarpiece())
        assertEquals(speaker, route.current(earpiece))
        assertEquals(true, route.onEarpiece())
        // The page's resync asks nothing again, even after the system moved the call.
        assertEquals(null, route.current(speaker))
        assertEquals(null, route.want("speaker"))
        assertEquals(null, route.current(earpiece))
        assertEquals(null, route.want("speaker"))
        // A new role is asked, unless Telecom is already there.
        assertEquals(null, route.want("earpiece"))
        assertEquals(speaker, route.want("speaker"))
        // A refused request is asked again at the next resync.
        val retry = RatspeakCallPolicy.Route()
        retry.endpoints(listOf(earpiece, speaker))
        retry.current(earpiece)
        assertEquals(speaker, retry.want("speaker"))
        assertEquals(null, retry.want("speaker"))
        retry.failed()
        assertEquals(speaker, retry.want("speaker"))
        // A new call keeps the role; a stopped route starts the next call on the default.
        retry.reset()
        assertEquals(null, retry.endpoints(listOf(earpiece, speaker)))
        assertEquals(speaker, retry.current(earpiece))
        retry.stop()
        retry.endpoints(listOf(earpiece, speaker, buds))
        assertEquals(buds, retry.current(earpiece))
        assertEquals("{\"outputs\":[{\"id\":\"receiver\",\"kind\":\"receiver\",\"name\":\"Phone\"}," +
            "{\"id\":\"speaker\",\"kind\":\"speaker\",\"name\":\"Speaker\"}," +
            "{\"id\":\"ep-b1d5\",\"kind\":\"bluetooth\",\"name\":\"Pixel Buds\"}],\"current\":\"receiver\"}", retry.json())
    }

    @Test fun muteJoinsTelecomWithoutEchoes() {
        // The system's mute: a change that differs from the page's.
        assertTrue(RatspeakCallPolicy.forwardsSystemMute(previous = false, muted = true, page = false))
        assertTrue(RatspeakCallPolicy.forwardsSystemMute(previous = true, muted = false, page = true))
        assertFalse(RatspeakCallPolicy.forwardsSystemMute(previous = false, muted = false, page = true), "Telecom's first word")
        assertFalse(RatspeakCallPolicy.forwardsSystemMute(previous = false, muted = true, page = true), "already muted")
        assertFalse(RatspeakCallPolicy.forwardsSystemMute(previous = true, muted = true, page = false), "no change")
        // A watch's or car's request.
        assertTrue(RatspeakCallPolicy.forwardsSilence(requested = true, page = false))
        assertTrue(RatspeakCallPolicy.forwardsSilence(requested = false, page = true))
        assertFalse(RatspeakCallPolicy.forwardsSilence(requested = true, page = true), "the page's own, echoed")
    }

    @Test fun telecomsEndsAreTheCallsOnlyWhileThePageHasIt() {
        val link = "7d1e0c55aa20447f9c3b81e6d2f04a19"
        assertTrue(RatspeakCallPolicy.telecomEndsCall(link, link, disconnecting = false))
        assertFalse(RatspeakCallPolicy.telecomEndsCall(null, link, disconnecting = false), "the host already ended it")
        assertFalse(RatspeakCallPolicy.telecomEndsCall("8".repeat(32), link, disconnecting = false), "another call")
        assertFalse(RatspeakCallPolicy.telecomEndsCall(link, link, disconnecting = true), "our own disconnect")
        val cause = android.telecom.DisconnectCause.LOCAL
        assertEquals(cause, RatspeakCallPolicy.disconnectCause(endedHere = true, hostLost = false))
        assertEquals(cause, RatspeakCallPolicy.disconnectCause(endedHere = true, hostLost = true))
        assertEquals(android.telecom.DisconnectCause.REMOTE, RatspeakCallPolicy.disconnectCause(endedHere = false, hostLost = false))
        assertEquals(android.telecom.DisconnectCause.ERROR, RatspeakCallPolicy.disconnectCause(endedHere = false, hostLost = true))
    }

    // A swiped window never ends a call, from its ring or dial until nothing of it is left.
    @Test fun aCallKeepsTheProcessPastItsWindowFromItsRingOrDial() {
        fun keeps(host: Boolean = false, page: Boolean = false, service: Boolean = false, audio: Boolean = false) =
            RatspeakCallPolicy.keepsProcess(hostCall = host, pageCall = page, callService = service, callAudio = audio)
        assertFalse(keeps(), "no call: the process ends with its window")
        assertTrue(keeps(host = true)) // ringing, before any page or audio
        assertTrue(keeps(page = true)) // dialing, before the host's first event
        assertTrue(keeps(host = true, page = true)) // connected, its audio not open yet
        assertTrue(keeps(service = true)) // Telecom's disconnect still under way
        assertTrue(keeps(audio = true))
    }

    @Test fun theHostsEndClearsThePagesCallUnlessThePageShowsAnother() {
        val link = "7d1e0c55aa20447f9c3b81e6d2f04a19"
        val other = "8".repeat(32)
        assertTrue(RatspeakCallPolicy.hostEndsPageCall(link, link, lost = false))
        assertTrue(RatspeakCallPolicy.hostEndsPageCall(null, link, lost = false))
        assertTrue(RatspeakCallPolicy.hostEndsPageCall(link, "", lost = false)) // the host has no call at all
        assertTrue(RatspeakCallPolicy.hostEndsPageCall(other, link, lost = true)) // the host went
        assertFalse(RatspeakCallPolicy.hostEndsPageCall(other, link, lost = false), "the page's newer call")
    }

    private fun assertFalse(condition: Boolean, message: String) = assertFalse(message, condition)
}
