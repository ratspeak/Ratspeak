package org.ratspeak.android

import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import java.io.File
import java.util.concurrent.Executors
import org.ratspeak.core.client.RatspeakCore
import org.ratspeak.core.client.RatspeakProfileSecrets

/**
 * What Ratspeak's Rust reads to pick its host (`android_client.rs`): whether
 * Ratspeak Core is installed with a trusted signer and set up, what Ratspeak
 * holds of the profile (never claiming it: only Ratspeak Core's question
 * does), and the no-backup folder for the own host's lock and Core's claim;
 * and Ratspeak Core's client, used only once it is set up. Called from the
 * Rust follower's own thread, never the main one.
 */
@SuppressLint("StaticFieldLeak") // The application context only.
object RatspeakStandalone {
    @Volatile private var context: Context? = null

    /** The window's process, before its Rust reads anything here. */
    fun attach(context: Context) {
        this.context = context.applicationContext
    }

    private fun app(): Context? = context

    @JvmStatic
    fun installed(): Boolean = app()?.let(RatspeakHostClient::installed) ?: false

    /** False while the installed Ratspeak Core is too old to take the profile; true without one. */
    @JvmStatic
    fun coreCurrent(): Boolean = app()?.let(::coreCurrent) ?: true

    fun coreCurrent(context: Context): Boolean = try {
        val core = context.packageManager.getPackageInfo(RatspeakCore.PACKAGE, PackageManager.GET_META_DATA)
        RatspeakWindowPolicy.coreTakesProfile(
            core.versionName,
            encrypted = RatspeakProfileSecrets.encrypted(context.dataDir),
            opensEncrypted = core.applicationInfo?.metaData?.getBoolean(RatspeakWindowPolicy.CORE_OPENS_ENCRYPTED) == true,
        )
    } catch (_: PackageManager.NameNotFoundException) {
        true
    }

    /** Ratspeak Core's own answer: 1 set up, 0 not yet, -1 it could not say. */
    @JvmStatic
    fun coreSetUp(): Int = when (app()?.let(RatspeakCore::setUp)) {
        true -> 1
        false -> 0
        null -> -1
    }

    /**
     * Ratspeak Core's client, once it is set up: `start` also starts its
     * service (this window is on screen), else it only binds.
     */
    @JvmStatic
    fun useCore(start: Boolean) {
        val context = app() ?: return
        if (start) RatspeakHostClient.open(context) else RatspeakHostClient.attach(context)
    }

    /**
     * Continue anyway with Ratspeak Core stopped: bind its offline host while
     * this window is seen (`on`), let it go on hide. Connections come from it
     * through [RatspeakHostClient.openConnection] while the full host does not serve.
     */
    @JvmStatic
    fun useOffline(on: Boolean) {
        val context = app() ?: return
        if (on) RatspeakHostClient.openOffline(context) else RatspeakHostClient.closeOffline(context)
    }

    /** Ratspeak Core's word on serving its profile offline and why: `1 ok`, `0 <reason>`, or `-1 unanswered`. */
    @JvmStatic
    fun offlinePossible(): String {
        val probe = app()?.let(RatspeakHostClient::offlineProbe) ?: return "-1 unanswered"
        return "${if (probe.first) 1 else 0} ${probe.second}"
    }

    @JvmStatic
    fun profileState(): Int = app()?.let(RatspeakProfileHandoverService.Handover::localState)
        ?: org.ratspeak.core.client.IRatspeakProfileHandover.STATE_HOLDING

    @JvmStatic
    fun noBackupDir(): String = app()?.noBackupFilesDir?.absolutePath.orEmpty()

    /** Callers sit on the main thread (the call service, onTrimMemory); the natives never run there. */
    private val worker = Executors.newSingleThreadExecutor { task ->
        Thread(task, "RatspeakStandalone").apply { isDaemon = true }
    }

    /** A call keeps the own host running while the window is away. */
    @JvmStatic
    fun callActive(active: Boolean) {
        worker.execute { if (loaded()) nativeCallActive(active) }
    }

    /** The window is short of memory: the own host gives back what it can. */
    @JvmStatic
    fun memoryPressure() {
        worker.execute { if (loaded()) nativeMemoryPressure() }
    }

    /** The window's library, which defines these, loads with the window. */
    private fun loaded(): Boolean = try {
        System.loadLibrary("ratspeak_lib")
        true
    } catch (_: UnsatisfiedLinkError) {
        false
    }

    internal fun claimFile(noBackup: File) = File(noBackup, "profile-claimed")

    internal fun lockFile(noBackup: File) = File(noBackup, "standalone.lock")

    @JvmStatic private external fun nativeCallActive(active: Boolean)
    @JvmStatic private external fun nativeMemoryPressure()
}
