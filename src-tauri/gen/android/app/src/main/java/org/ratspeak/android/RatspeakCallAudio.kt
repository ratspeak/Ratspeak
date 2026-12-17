package org.ratspeak.android

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import androidx.annotation.RequiresApi

/**
 * A call's route, focus and proximity in this window's process, which holds
 * the call's audio. The page primes it while dialing or answering,
 * names the call once established, and stops it when the call ends; the
 * host's call streams start it too if the page has not yet. While
 * Core-Telecom holds the call, Telecom owns the route and focus: the role
 * goes to [RatspeakCallService.requestRoute] and `AudioManager` is left
 * alone; only a call Telecom refused sets the mode, device and focus here.
 */
object RatspeakCallAudio {
    private val lock = Any()
    private val handler = Handler(Looper.getMainLooper())
    private val focusListener = AudioManager.OnAudioFocusChangeListener { }
    private var focusRequest: AudioFocusRequest? = null
    private var proximityWakeLock: PowerManager.WakeLock? = null
    private var active = false
    /** This object holds `AudioManager`'s mode, device and focus: Telecom does not hold the call. */
    private var legacy = false
    private var route = "earpiece"

    @JvmStatic
    fun isActive(): Boolean = synchronized(lock) { active }

    /** The page's `prime`: before the call's audio exists, so the route is ready when it does. */
    @JvmStatic
    fun prime(context: Context, role: String): Boolean = synchronized(lock) {
        if (active) updateRouteLocked(context.applicationContext, role) else startLocked(context, role)
    }

    /** The page's `start`, for the established call `sessionToken` (its link id). */
    @JvmStatic
    fun start(context: Context, sessionToken: String, role: String): Boolean = synchronized(lock) {
        if (!RatspeakWindowPolicy.validCallSessionToken(sessionToken)) return false
        if (active) updateRouteLocked(context.applicationContext, role) else startLocked(context, role)
    }

    /** The host opened a call's streams: keep the page's route, or take the last one. */
    internal fun ensure(context: Context): Boolean = synchronized(lock) {
        active || startLocked(context, route)
    }

    @JvmStatic
    fun stop(context: Context, waitForNoProximity: Boolean = true): Boolean {
        synchronized(lock) { stopLocked(context.applicationContext, waitForNoProximity) }
        // Outside the lock: the device takes its own, and calls in here holding it.
        RatspeakAudioDevice.callRouteStopped()
        return true
    }

    private fun startLocked(context: Context, initialRoute: String): Boolean {
        if (RatspeakVoiceMemoAudio.isActive()) return false
        val application = context.applicationContext
        val manager = application.getSystemService(AudioManager::class.java) ?: return false
        val requestedRoute = RatspeakWindowPolicy.callRole(initialRoute)
        if (RatspeakCallService.telecomOwnsAudio()) {
            RatspeakCallService.requestRoute(requestedRoute)
            try { syncProximity(application, telecomEarpiece(requestedRoute)) } catch (_: Throwable) {}
            legacy = false
            route = requestedRoute
            active = true
            return true
        }
        val preferEarpiece = requestedRoute != "speaker"
        if (!requestFocus(manager) || !configureRoute(manager, requestedRoute)) {
            rollbackStart(manager)
            return false
        }
        try {
            syncProximity(application, preferEarpiece)
        } catch (_: Throwable) {
            rollbackStart(manager)
            return false
        }
        legacy = true
        route = requestedRoute
        active = true
        return true
    }

    private fun stopLocked(context: Context, waitForNoProximity: Boolean) {
        if (!active) return
        active = false
        releaseProximity(waitForNoProximity)
        RatspeakCallService.routeStopped()
        if (!legacy) return
        legacy = false
        val manager = context.getSystemService(AudioManager::class.java)
        if (manager != null) {
            @Suppress("DEPRECATION")
            manager.isSpeakerphoneOn = false
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                try { manager.clearCommunicationDevice() } catch (_: Throwable) {}
            }
            manager.mode = AudioManager.MODE_NORMAL
            abandonFocus(manager)
        }
    }

    private fun updateRouteLocked(context: Context, requestedRole: String): Boolean {
        if (!active) return false
        val manager = context.getSystemService(AudioManager::class.java) ?: return false
        val nextRoute = RatspeakWindowPolicy.callRole(requestedRole)
        if (!legacy) {
            RatspeakCallService.requestRoute(nextRoute)
            syncProximity(context, telecomEarpiece(nextRoute))
            route = nextRoute
            return true
        }
        val preferEarpiece = nextRoute != "speaker"
        if (!configureRoute(manager, nextRoute)) return false
        syncProximity(context, preferEarpiece)
        route = nextRoute
        return true
    }

    /** Telecom took the call: it owns the route and focus from here, so this lets them go and hands it the role. */
    internal fun telecomTookCall(context: Context) = synchronized(lock) {
        if (!active) return@synchronized
        if (legacy) {
            legacy = false
            context.applicationContext.getSystemService(AudioManager::class.java)?.let { manager ->
                releaseRoute(manager)
                abandonFocus(manager)
            }
        }
        RatspeakCallService.requestRoute(route)
        runCatching { syncProximity(context.applicationContext, telecomEarpiece(route)) }
    }

    /** Telecom refused the call: the route and focus are set here after all. */
    internal fun telecomUnavailable(context: Context) = synchronized(lock) {
        if (!active || legacy) return@synchronized
        val application = context.applicationContext
        val manager = application.getSystemService(AudioManager::class.java) ?: return@synchronized
        if (requestFocus(manager) && configureRoute(manager, route)) {
            legacy = true
            runCatching { syncProximity(application, route != "speaker") }
        }
    }

    /** Telecom's endpoint changed: the proximity lock follows the earpiece. */
    internal fun endpointChanged(context: Context, earpiece: Boolean) = synchronized(lock) {
        if (active && !legacy) runCatching { syncProximity(context.applicationContext, earpiece) }
    }

    private fun telecomEarpiece(role: String): Boolean = RatspeakCallService.onEarpiece() ?: (role != "speaker")

    private fun releaseRoute(manager: AudioManager) {
        @Suppress("DEPRECATION")
        try { manager.isSpeakerphoneOn = false } catch (_: Throwable) {}
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try { manager.clearCommunicationDevice() } catch (_: Throwable) {}
        }
        try { manager.mode = AudioManager.MODE_NORMAL } catch (_: Throwable) {}
    }

    private fun requestFocus(manager: AudioManager): Boolean {
        if (focusRequest != null) return true
        val attributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(attributes)
            .setOnAudioFocusChangeListener(focusListener, handler)
            .build()
        val result = manager.requestAudioFocus(request)
        if (result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) focusRequest = request
        return result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    }

    private fun abandonFocus(manager: AudioManager) {
        focusRequest?.let { try { manager.abandonAudioFocusRequest(it) } catch (_: Throwable) {} }
        focusRequest = null
    }

    private fun configureRoute(manager: AudioManager, role: String): Boolean {
        val preferEarpiece = role != "speaker"
        return try {
            manager.mode = AudioManager.MODE_IN_COMMUNICATION
            @Suppress("DEPRECATION")
            manager.isSpeakerphoneOn = !preferEarpiece
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
            val selected = selectDevice(manager, role)
            if (selected == null) {
                manager.clearCommunicationDevice()
                return true
            }
            val current = manager.communicationDevice
            if (current != null && current.type != selected.type) manager.clearCommunicationDevice()
            if (!manager.setCommunicationDevice(selected)) {
                @Suppress("DEPRECATION")
                manager.isSpeakerphoneOn = !preferEarpiece
            }
            true
        } catch (_: Throwable) {
            false
        }
    }

    private fun rollbackStart(manager: AudioManager) {
        active = false
        legacy = false
        releaseProximity(false)
        releaseRoute(manager)
        abandonFocus(manager)
    }

    /** A headset or Bluetooth device wins over the earpiece; the speaker only when asked. */
    @RequiresApi(Build.VERSION_CODES.S)
    internal fun selectDevice(manager: AudioManager, preferEarpiece: Boolean): AudioDeviceInfo? =
        selectDevice(manager, if (preferEarpiece) "earpiece" else "speaker")

    /** The role's device: the speaker, the phone's own earpiece, one chosen device while it is there, or the default. */
    @RequiresApi(Build.VERSION_CODES.S)
    internal fun selectDevice(manager: AudioManager, role: String): AudioDeviceInfo? {
        val devices = try { manager.availableCommunicationDevices } catch (_: Throwable) { return null }
        val preferEarpiece = role != "speaker"
        RatspeakWindowPolicy.callRoleDevice(role)?.let { id ->
            devices.firstOrNull { it.isSink && it.id == id }?.let { return it }
        }
        if (role == "receiver") {
            devices.firstOrNull { it.isSink && it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }?.let { return it }
        }
        if (!preferEarpiece) {
            devices.firstOrNull { it.isSink && it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
                ?.let { return it }
        }
        devices.firstOrNull { device ->
            device.isSink && when (device.type) {
                AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
                AudioDeviceInfo.TYPE_BLE_HEADSET,
                AudioDeviceInfo.TYPE_USB_HEADSET,
                AudioDeviceInfo.TYPE_WIRED_HEADSET,
                AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> true
                else -> false
            }
        }?.let { return it }
        val builtIn = if (preferEarpiece) {
            AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
        } else {
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
        }
        return devices.firstOrNull { it.isSink && it.type == builtIn }
            ?: devices.firstOrNull { it.isSink && it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
    }

    /** The outputs a call can use, for the page's Audio sheet: Telecom's endpoints while it holds the call, else none before Android 12. */
    @JvmStatic
    fun outputs(context: Context): String {
        if (RatspeakCallService.telecomOwnsAudio()) return RatspeakCallService.outputsJson()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return RatspeakWindowPolicy.callOutputsJson(emptyList(), null)
        val manager = context.applicationContext.getSystemService(AudioManager::class.java)
            ?: return RatspeakWindowPolicy.callOutputsJson(emptyList(), null)
        return try {
            val devices = manager.availableCommunicationDevices.filter { it.isSink }
            val outputs = devices.mapNotNull { RatspeakWindowPolicy.callOutput(it.id, it.type, it.productName?.toString()) }
            val current = manager.communicationDevice?.let {
                RatspeakWindowPolicy.callOutput(it.id, it.type, it.productName?.toString())?.id
            }
            RatspeakWindowPolicy.callOutputsJson(outputs, current)
        } catch (_: Throwable) {
            RatspeakWindowPolicy.callOutputsJson(emptyList(), null)
        }
    }

    private fun syncProximity(context: Context, preferEarpiece: Boolean) {
        if (!preferEarpiece) {
            releaseProximity(true)
            return
        }
        acquireProximity(context)
    }

    @SuppressLint("WakelockTimeout")
    private fun acquireProximity(context: Context) {
        val manager = context.getSystemService(PowerManager::class.java) ?: return
        if (!manager.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) return
        val wakeLock = proximityWakeLock ?: try {
            manager.newWakeLock(
                PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK,
                "Ratspeak:LXSTProximity",
            ).apply { setReferenceCounted(false) }.also { proximityWakeLock = it }
        } catch (_: Throwable) {
            null
        } ?: return
        if (!wakeLock.isHeld) try { wakeLock.acquire() } catch (_: Throwable) {}
    }

    private fun releaseProximity(waitForNoProximity: Boolean) {
        val wakeLock = proximityWakeLock ?: return
        try {
            if (wakeLock.isHeld) {
                if (waitForNoProximity) {
                    wakeLock.release(PowerManager.RELEASE_FLAG_WAIT_FOR_NO_PROXIMITY)
                } else {
                    wakeLock.release()
                }
            }
        } catch (_: Throwable) {}
        proximityWakeLock = null
    }
}
