package org.ratspeak.android

import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.ratspeak.core.client.RatspeakHandoverManifest

class RatspeakProfileHandoverServiceTest {
    private val dataDir: File = Files.createTempDirectory("ratspeak-data").toFile()

    @After
    fun cleanUp() {
        dataDir.deleteRecursively()
    }

    @Test
    fun theManifestListsEmptyFoldersAndMoreFilesThanOneReplyHolds() {
        val unused = File(dataDir, ".ratspeak/identities/${"a".repeat(32)}")
        File(unused, "lxmf").mkdirs()
        File(unused, "ratchets").mkdirs()
        File(unused, "identity").writeText("key")
        val announces = File(dataDir, ".ratspeak/reticulum/storage/cache/announces").apply { mkdirs() }
        repeat(5_001) { File(announces, "%064x".format(it)).writeText("a") }
        Files.createSymbolicLink(File(dataDir, ".ratspeak/link").toPath(), File("/etc").toPath())

        val entries = RatspeakProfileHandoverService.Handover.manifest(dataDir, ".ratspeak")
        val folders = entries.filter { it.folder }.map { it.path }.toSet()
        for (folder in listOf(".ratspeak", ".ratspeak/identities", "${rel(unused)}/lxmf", "${rel(unused)}/ratchets")) {
            assertTrue(folder, folder in folders)
        }
        assertEquals(5_002, entries.count { !it.folder })
        assertTrue(entries.none { it.path == ".ratspeak/link" })
        val sent = ByteArrayOutputStream().also { RatspeakHandoverManifest.write(entries, it) }.toByteArray()
        assertEquals(entries, RatspeakHandoverManifest.read(sent.inputStream()))
        assertEquals(
            listOf(RatspeakHandoverManifest.Entry("${rel(unused)}/identity", folder = false)),
            RatspeakProfileHandoverService.Handover.manifest(dataDir, "${rel(unused)}/identity"),
        )
        assertEquals(emptyList<RatspeakHandoverManifest.Entry>(), RatspeakProfileHandoverService.Handover.manifest(dataDir, "shared_prefs"))
    }

    private fun rel(file: File) = file.relativeTo(dataDir).path
}
