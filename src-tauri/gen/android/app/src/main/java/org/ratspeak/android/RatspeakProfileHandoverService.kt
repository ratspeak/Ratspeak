package org.ratspeak.android

import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Binder
import android.os.Bundle
import android.os.IBinder
import android.os.ParcelFileDescriptor
import android.util.Base64
import java.io.File
import java.io.FileOutputStream
import java.nio.channels.FileChannel
import java.nio.file.StandardOpenOption
import java.nio.file.Files
import java.nio.file.LinkOption
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.ratspeak.core.client.IRatspeakProfileHandover
import org.ratspeak.core.client.RatspeakCore
import org.ratspeak.core.client.RatspeakHandoverManifest
import org.ratspeak.core.client.RatspeakProfileSecrets

/**
 * Hands the host's profile, which Ratspeak 1.x, the one-package app and
 * Ratspeak's own host kept in this package's `dataDir`, to Ratspeak Core
 * once. It sends only the host's entries
 * ([RatspeakWindowPolicy.PROFILE_ENTRIES]), the secret that opens them, and the
 * shared-instance credentials this package's Keystore keys unwrap, and only while Ratspeak's
 * own host does not serve them: Core's question claims the profile first, so
 * that host never starts on it again. Once Core has checked what it serves, it
 * releases this copy, which is deleted and the move remembered with the app's
 * backed-up files, so a restore never offers an old copy again.
 */
class RatspeakProfileHandoverService : Service() {
    private val binder = object : IRatspeakProfileHandover.Stub() {
        override fun state(): Int {
            trust()
            // Asked before the claim: an older Ratspeak Core never stops this app's own host.
            requireCurrentCore()
            return Handover.state(this@RatspeakProfileHandoverService)
        }

        override fun list(relativeDir: String): Array<String> {
            trust()
            requireCurrentCore()
            Handover.requireFree(this@RatspeakProfileHandoverService)
            return Handover.list(dataDir, relativeDir).toTypedArray()
        }

        override fun open(relativePath: String): ParcelFileDescriptor {
            trust()
            requireCurrentCore()
            Handover.requireFree(this@RatspeakProfileHandoverService)
            val file = Handover.regularFile(dataDir, relativePath)
                ?: throw IllegalArgumentException("not a profile file")
            return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
        }

        override fun credentials(): Bundle {
            trust()
            requireCurrentCore()
            Handover.requireFree(this@RatspeakProfileHandoverService)
            return Handover.credentials(this@RatspeakProfileHandoverService)
        }

        override fun release(relativePaths: Array<String>) {
            trust()
            Handover.release(this@RatspeakProfileHandoverService, relativePaths.toList())
        }

        // Ratspeak Core's first run, before its agreement: what is here, with no claim.
        override fun peek(): Int {
            trust()
            return Handover.localState(this@RatspeakProfileHandoverService)
        }

        override fun handoverVersion(): Int {
            trust()
            return RatspeakHandoverManifest.VERSION
        }

        // The claim keeps the own host from writing while Ratspeak Core lists and copies.
        override fun manifest(relativeDir: String): ParcelFileDescriptor {
            trust()
            requireCurrentCore()
            Handover.requireFree(this@RatspeakProfileHandoverService)
            return RatspeakHandoverManifest.serve(Handover.manifest(dataDir, relativeDir))
        }

        override fun profileSecrets(): Bundle {
            trust()
            requireCurrentCore()
            Handover.requireFree(this@RatspeakProfileHandoverService)
            return Bundle().apply {
                RatspeakProfileSecrets.current(this@RatspeakProfileHandoverService)
                    ?.let { (id, secret) -> putByteArray(id, secret) }
            }
        }
    }

    /** Only a Ratspeak Core that keeps every folder of the profile, and opens it, takes it. */
    private fun requireCurrentCore() {
        if (Binder.getCallingUid() == android.os.Process.myUid()) return
        if (!RatspeakStandalone.coreCurrent(this)) throw SecurityException("update Ratspeak Core first")
    }

    private fun trust() {
        if (!RatspeakCore.callerTrusted(this)) throw SecurityException("untrusted caller")
    }

    override fun onBind(intent: Intent?): IBinder = binder

    internal object Handover {
        private const val MARKER = "profile-handed-over"
        private const val CREDENTIALS = "shared_instance_credentials"
        private const val KEY_ALIAS = "ratspeak.shared-instance.v1"
        private val lock = Any()

        // With the app's backed-up files, so a restored Ratspeak knows its copy went.
        private fun marker(context: Context) = File(context.filesDir, MARKER)
        // Where builds before 2.0's backups kept it.
        private fun oldMarker(context: Context) = File(context.noBackupFilesDir, MARKER)

        /** What this app holds, never claiming it: for the window's own decisions. */
        fun localState(context: Context): Int = synchronized(lock) {
            RatspeakWindowPolicy.profileState(
                marker(context).exists() || oldMarker(context).exists(),
                RatspeakWindowPolicy.PROFILE_ENTRIES.any { File(context.dataDir, it).exists() },
            )
        }

        /** Ratspeak Core's question: a held profile is claimed, then the own host's lock is read. */
        fun state(context: Context): Int = synchronized(lock) {
            RatspeakWindowPolicy.claimedState(localState(context), { claim(context) }) { ownHostServes(context) }
        }

        /** Files leave only under a claim and while the own host does not serve. */
        fun requireFree(context: Context) {
            if (!RatspeakStandalone.claimFile(context.noBackupFilesDir).exists() || ownHostServes(context)) {
                throw IllegalStateException("Ratspeak's own host serves the profile")
            }
        }

        private fun claim(context: Context) {
            val file = RatspeakStandalone.claimFile(context.noBackupFilesDir)
            if (file.exists()) return
            FileOutputStream(file).use { it.fd.sync() }
            FileChannel.open(context.noBackupFilesDir.toPath(), StandardOpenOption.READ).use { it.force(true) }
        }

        /** The own host holds its lock while it may write; another process's lock reads as held. */
        private fun ownHostServes(context: Context): Boolean {
            val path = RatspeakStandalone.lockFile(context.noBackupFilesDir).toPath()
            return FileChannel.open(path, StandardOpenOption.CREATE, StandardOpenOption.WRITE).use { channel ->
                val taken = channel.tryLock() ?: return@use true
                taken.release()
                false
            }
        }

        /** Every folder and regular file under `relativeDir`, never through a link: what [manifest] streams. */
        fun manifest(dataDir: File, relativeDir: String): List<RatspeakHandoverManifest.Entry> = synchronized(lock) {
            val root = RatspeakWindowPolicy.profileFile(dataDir, relativeDir) ?: return emptyList()
            val found = mutableListOf<RatspeakHandoverManifest.Entry>()
            if (regularFile(dataDir, relativeDir) != null) return listOf(RatspeakHandoverManifest.Entry(relativeDir, folder = false))
            if (Files.isSymbolicLink(root.toPath()) || !Files.isDirectory(root.toPath(), LinkOption.NOFOLLOW_LINKS)) {
                return emptyList()
            }
            fun walk(dir: File, relative: String) {
                found += RatspeakHandoverManifest.Entry(relative, folder = true)
                for (child in dir.listFiles().orEmpty().sortedBy { it.name }) {
                    val path = child.toPath()
                    val name = "$relative/${child.name}"
                    when {
                        Files.isSymbolicLink(path) -> Unit
                        Files.isDirectory(path, LinkOption.NOFOLLOW_LINKS) -> walk(child, name)
                        Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS) ->
                            found += RatspeakHandoverManifest.Entry(name, folder = false)
                    }
                }
            }
            walk(root, relativeDir)
            found
        }

        fun list(dataDir: File, relativeDir: String): List<String> = synchronized(lock) {
            val root = RatspeakWindowPolicy.profileFile(dataDir, relativeDir) ?: return emptyList()
            if (regularFile(dataDir, relativeDir) != null) return listOf(relativeDir)
            if (!Files.isDirectory(root.toPath(), LinkOption.NOFOLLOW_LINKS)) return emptyList()
            val found = mutableListOf<String>()
            fun walk(dir: File, prefix: String) {
                for (child in dir.listFiles().orEmpty().sortedBy { it.name }) {
                    val path = child.toPath()
                    val relative = "$prefix/${child.name}"
                    when {
                        Files.isSymbolicLink(path) -> Unit
                        Files.isDirectory(path, LinkOption.NOFOLLOW_LINKS) -> walk(child, relative)
                        Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS) -> found.add(relative)
                    }
                }
            }
            walk(root, relativeDir)
            found
        }

        /** A regular file of the profile, never through a link. */
        fun regularFile(dataDir: File, relative: String): File? {
            val file = RatspeakWindowPolicy.profileFile(dataDir, relative) ?: return null
            var current: File? = file
            while (current != null && current != dataDir) {
                if (Files.isSymbolicLink(current.toPath())) return null
                current = current.parentFile
            }
            return file.takeIf { Files.isRegularFile(it.toPath(), LinkOption.NOFOLLOW_LINKS) }
        }

        fun credentials(context: Context): Bundle = synchronized(lock) {
            val out = Bundle()
            val stored = context.getSharedPreferences(CREDENTIALS, Context.MODE_PRIVATE).all
            if (stored.isEmpty()) return out
            val key = (KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
                .getKey(KEY_ALIAS, null) as? SecretKey) ?: return out
            for ((id, value) in stored) {
                val encoded = value as? String ?: continue
                if (encoded.length > 2048) continue
                val sealed = try { Base64.decode(encoded, Base64.NO_WRAP) } catch (_: Exception) { continue }
                if (sealed.size !in 29..1052) continue
                try {
                    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                    cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, sealed.copyOfRange(0, 12)))
                    cipher.updateAAD(id.toByteArray(Charsets.UTF_8))
                    out.putByteArray(id, cipher.doFinal(sealed, 12, sealed.size - 12))
                } catch (_: Exception) {
                    Log.w("RatspeakHandover", "credential_unreadable")
                }
            }
            out
        }

        /** The network has the profile: this copy and its credentials go. */
        // Commit's result is the point; KTX edit would discard it.
        @Suppress("UseKtx")
        fun release(context: Context, relativePaths: List<String>) = synchronized(lock) {
            val dataDir = context.dataDir
            for (relative in relativePaths) {
                regularFile(dataDir, relative)?.delete()
            }
            for (entry in RatspeakWindowPolicy.PROFILE_ENTRIES) pruneEmpty(File(dataDir, entry))
            check(marker(context).exists() || marker(context).createNewFile())
            RatspeakStandalone.claimFile(context.noBackupFilesDir).delete()
            RatspeakProfileSecrets.deleteAll(context)
            check(context.getSharedPreferences(CREDENTIALS, Context.MODE_PRIVATE).edit().clear().commit())
            context.deleteSharedPreferences(CREDENTIALS)
            try {
                KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(KEY_ALIAS)
            } catch (_: Exception) {
            }
        }

        private fun pruneEmpty(dir: File) {
            val path = dir.toPath()
            if (Files.isSymbolicLink(path) || !Files.isDirectory(path, LinkOption.NOFOLLOW_LINKS)) return
            dir.listFiles().orEmpty().forEach(::pruneEmpty)
            if (dir.listFiles().isNullOrEmpty()) dir.delete()
        }
    }
}
