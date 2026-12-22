package org.ratspeak.android

import android.media.AudioDeviceInfo
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RatspeakWindowPolicyTest {
    private val data = File("/data/user/0/org.ratspeak.android")

    @Test fun onlyARatspeakCoreFrom101TakesTheProfile() {
        for (version in listOf("1.0.1", "1.0.2", "1.1.0", "2.0.0", "1.0.1-rc.1", "1.0.10")) {
            assertTrue(version, RatspeakWindowPolicy.coreTakesProfile(version, encrypted = false, opensEncrypted = false))
            assertTrue(version, RatspeakWindowPolicy.coreTakesProfile(version, encrypted = true, opensEncrypted = true))
            assertFalse(version, RatspeakWindowPolicy.coreTakesProfile(version, encrypted = true, opensEncrypted = false))
        }
        for (version in listOf("1.0.0", "0.9.9", "1.0", "1.0.0-rc.2", "", "abc", null)) {
            assertFalse("$version", RatspeakWindowPolicy.coreTakesProfile(version, encrypted = false, opensEncrypted = false))
        }
    }

    @Test fun attachmentMemoryPressureDoesNotTreatPickerLifecycleAsPressure() {
        assertNull(RatspeakWindowPolicy.attachmentMemoryPressure(5))
        assertEquals(false, RatspeakWindowPolicy.attachmentMemoryPressure(10))
        assertEquals(true, RatspeakWindowPolicy.attachmentMemoryPressure(15))
        assertNull(RatspeakWindowPolicy.attachmentMemoryPressure(20))
        assertEquals(false, RatspeakWindowPolicy.attachmentMemoryPressure(40))
        assertEquals(true, RatspeakWindowPolicy.attachmentMemoryPressure(60))
    }

    @Test fun notificationsNeedThePermissionTheAppSwitchAndTheMessageChannel() {
        assertEquals("denied", RatspeakWindowPolicy.notificationAuthorizationState(true, false, true, true))
        assertEquals("denied", RatspeakWindowPolicy.notificationAuthorizationState(false, true, false, true))
        assertEquals("denied", RatspeakWindowPolicy.notificationAuthorizationState(false, true, true, false))
        assertEquals("granted", RatspeakWindowPolicy.notificationAuthorizationState(true, true, true, true))
    }

    @Test fun coresQuestionClaimsAHeldProfileBeforeItLooksAtTheOwnHost() {
        val steps = mutableListOf<String>()
        val claim = { steps += "claim" }
        assertEquals(3, RatspeakWindowPolicy.claimedState(1, claim) { steps += "look"; true })
        assertEquals(listOf("claim", "look"), steps)
        steps.clear()
        assertEquals(1, RatspeakWindowPolicy.claimedState(1, claim) { steps += "look"; false })
        assertEquals(listOf("claim", "look"), steps)
        steps.clear()
        // Nothing held, or handed over: nothing to claim.
        assertEquals(0, RatspeakWindowPolicy.claimedState(0, claim) { steps += "look"; true })
        assertEquals(2, RatspeakWindowPolicy.claimedState(2, claim) { steps += "look"; true })
        assertEquals(emptyList<String>(), steps)
    }

    @Test fun aPlayInstallGetsTheStoreListingAndASideloadCoresReleases() {
        assertEquals(
            "https://play.google.com/store/apps/details?id=org.ratspeak.core",
            RatspeakWindowPolicy.networkDownloadUrl("com.android.vending"),
        )
        assertEquals("https://github.com/ratspeak/ratspeak-core/releases/latest", RatspeakWindowPolicy.networkDownloadUrl(null))
        assertEquals(
            "https://github.com/ratspeak/ratspeak-core/releases/latest",
            RatspeakWindowPolicy.networkDownloadUrl("com.google.android.packageinstaller"),
        )
    }

    @Test fun onlyTheHostsEntriesLeaveAndNeverThroughAnEscape() {
        assertEquals(File(data, ".ratspeak/ratspeak.db"), RatspeakWindowPolicy.profileFile(data, ".ratspeak/ratspeak.db"))
        assertEquals(File(data, "browser-access"), RatspeakWindowPolicy.profileFile(data, "browser-access"))
        assertEquals(
            File(data, ".ratspeak-namespace-ready"),
            RatspeakWindowPolicy.profileFile(data, ".ratspeak-namespace-ready"),
        )
        for (refused in listOf(
            "", "/etc/passwd", "../org.ratspeak.core", ".ratspeak/../shared_prefs/x.xml",
            ".ratspeak//ratspeak.db", ".ratspeak/./ratspeak.db", "app_webview/Default", "shared_prefs/a.xml",
            "cache", ".ratspeak-host.lock", ".ratspeak-host.sock", ".ratspeak/a\u0000b",
        )) {
            assertNull(refused, RatspeakWindowPolicy.profileFile(data, refused))
        }
        assertEquals(1, RatspeakWindowPolicy.profileState(false, true))
        assertEquals(0, RatspeakWindowPolicy.profileState(false, false))
        assertEquals(2, RatspeakWindowPolicy.profileState(true, true))
    }

    @Test fun callRoutesAreKeyedByALinkId() {
        assertTrue(RatspeakWindowPolicy.validCallSessionToken("ab".repeat(16)))
        assertFalse(RatspeakWindowPolicy.validCallSessionToken("pending"))
        assertFalse(RatspeakWindowPolicy.validCallSessionToken("ab".repeat(65)))
        assertFalse(RatspeakWindowPolicy.validCallSessionToken("ab:".repeat(8)))
    }

    @Test fun aCallPrebuffersLongerThanAMemoAndReportsEveryTwoSeconds() {
        assertEquals(5_760, RatspeakWindowPolicy.startThresholdFrames(48_000, call = true))
        assertEquals(1_920, RatspeakWindowPolicy.startThresholdFrames(48_000, call = false))
        assertFalse(RatspeakWindowPolicy.statsDue(1_000L, 1_999_999_999L))
        assertTrue(RatspeakWindowPolicy.statsDue(1_000L, 2_000_001_000L))
    }

    @Test fun startupUsesCapacityBeforeApi31AndTheAcceptedThresholdAfter() {
        assertEquals(10_560, RatspeakWindowPolicy.startupFrames(30, 10_560, 1_920))
        assertEquals(1_920, RatspeakWindowPolicy.startupFrames(31, 10_560, 1_920))
        assertEquals(10_560, RatspeakWindowPolicy.startupFrames(31, 10_560, 20_000))
        assertEquals(1, RatspeakWindowPolicy.startupFrames(31, 0, 0))
        assertEquals(1_920L, RatspeakWindowPolicy.startupPaddingFrames(10_560, 8_640))
        assertEquals(0L, RatspeakWindowPolicy.startupPaddingFrames(10_560, 11_520))
    }

    @Test fun playbackFollowsWhatTheListenerHeardNotWhatTheMixerTook() {
        // 4,800 frames in the mixer, the speaker 200 ms behind it.
        assertEquals(1_000L, RatspeakWindowPolicy.presentedFrames(4_800, 1_000, 0, 0, 48_000))
        assertEquals(1_480L, RatspeakWindowPolicy.presentedFrames(4_800, 1_000, 0, 10_000_000, 48_000))
        assertEquals(4_800L, RatspeakWindowPolicy.presentedFrames(4_800, 1_000, 0, 5_000_000_000, 48_000))
        assertEquals(4_800L, RatspeakWindowPolicy.presentedFrames(4_800, null, 0, 0, 48_000))
        assertEquals(1_000L, RatspeakWindowPolicy.presentedFrames(4_800, 1_000, 9, 0, 48_000))
    }

    @Test fun playedFramesLeaveOutTheStartupSilence() {
        // 960 real frames, then 960 of silence, then 1920 more real ones.
        assertEquals(500L, RatspeakWindowPolicy.playedFrames(500, 960, 960, 2_880))
        assertEquals(960L, RatspeakWindowPolicy.playedFrames(1_500, 960, 960, 2_880))
        assertEquals(1_040L, RatspeakWindowPolicy.playedFrames(2_000, 960, 960, 2_880))
        assertEquals(2_880L, RatspeakWindowPolicy.playedFrames(9_999, 960, 960, 2_880))
        // A short memo padded at its end plays exactly its own frames.
        assertEquals(960L, RatspeakWindowPolicy.playedFrames(1_920, 960, 960, 960))
        assertEquals(700L, RatspeakWindowPolicy.playedFrames(700, 0, 0, 2_880))
    }

    @Test fun aCallRouteIsEarpieceSpeakerReceiverOrOneListedDevice() {
        assertEquals("speaker", RatspeakWindowPolicy.callRole("speaker"))
        assertEquals("receiver", RatspeakWindowPolicy.callRole("receiver"))
        assertEquals("dev-42", RatspeakWindowPolicy.callRole("dev-42"))
        assertEquals("earpiece", RatspeakWindowPolicy.callRole("dev-x"))
        assertEquals("earpiece", RatspeakWindowPolicy.callRole("Speaker"))
        assertEquals("earpiece", RatspeakWindowPolicy.callRole(""))
        val endpoint = "ep-6f1c2a9e-0b7d-4c3e-9a51-2d8e4f7b1c03"
        assertEquals(endpoint, RatspeakWindowPolicy.callRole(endpoint))
        assertEquals("earpiece", RatspeakWindowPolicy.callRole("ep-"))
        assertEquals("earpiece", RatspeakWindowPolicy.callRole("ep-NOT/HEX"))
        assertEquals("earpiece", RatspeakWindowPolicy.callRole("ep-" + "a".repeat(65)))
        assertNull(RatspeakWindowPolicy.callRoleDevice(endpoint))
        assertEquals(42, RatspeakWindowPolicy.callRoleDevice("dev-42"))
        assertNull(RatspeakWindowPolicy.callRoleDevice("speaker"))
    }

    @Test fun callOutputsListThePhoneItsSpeakerAndEachHeadsetByName() {
        val outputs = listOfNotNull(
            RatspeakWindowPolicy.callOutput(1, AudioDeviceInfo.TYPE_BUILTIN_EARPIECE, "Pixel"),
            RatspeakWindowPolicy.callOutput(2, AudioDeviceInfo.TYPE_BUILTIN_SPEAKER, "Pixel"),
            RatspeakWindowPolicy.callOutput(7, AudioDeviceInfo.TYPE_BLUETOOTH_SCO, " Pixel Buds \"Pro\" "),
            RatspeakWindowPolicy.callOutput(9, AudioDeviceInfo.TYPE_WIRED_HEADSET, "h2w"),
            RatspeakWindowPolicy.callOutput(11, AudioDeviceInfo.TYPE_TELEPHONY, "tel"),
            RatspeakWindowPolicy.callOutput(7, AudioDeviceInfo.TYPE_BLUETOOTH_SCO, "Again"),
        )
        assertEquals(
            "{\"outputs\":[{\"id\":\"receiver\",\"kind\":\"receiver\",\"name\":\"Phone\"}," +
                "{\"id\":\"speaker\",\"kind\":\"speaker\",\"name\":\"Speaker\"}," +
                "{\"id\":\"dev-7\",\"kind\":\"bluetooth\",\"name\":\"Pixel Buds \\\"Pro\\\"\"}," +
                "{\"id\":\"dev-9\",\"kind\":\"headphones\",\"name\":\"Headphones\"}],\"current\":\"dev-7\"}",
            RatspeakWindowPolicy.callOutputsJson(outputs, "dev-7"),
        )
        assertEquals("{\"outputs\":[]}", RatspeakWindowPolicy.callOutputsJson(emptyList(), "dev-7"))
        assertEquals("Bluetooth", RatspeakWindowPolicy.callOutput(3, AudioDeviceInfo.TYPE_BLE_HEADSET, null)?.name)
    }
}
