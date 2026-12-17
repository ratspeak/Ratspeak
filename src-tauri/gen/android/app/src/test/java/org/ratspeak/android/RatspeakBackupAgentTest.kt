package org.ratspeak.android

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element

class RatspeakBackupAgentTest {
    private val domains = mapOf("root" to "", "file" to "files/", "database" to "databases/", "sharedpref" to "shared_prefs/")

    /** Each rule set's excludes, as paths under the data directory. */
    private fun excludes(xml: String): Map<String, List<String>> {
        val document = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("src/main/res/xml/$xml"))
        val sets = document.documentElement.let { root ->
            if (root.tagName == "full-backup-content") listOf(root) else
                root.childNodes.let { nodes -> (0 until nodes.length).mapNotNull { nodes.item(it) as? Element } }
        }
        return sets.associate { set ->
            val nodes = set.getElementsByTagName("exclude")
            set.tagName to (0 until nodes.length).map { nodes.item(it) as Element }
                .map { domains.getValue(it.getAttribute("domain")) + it.getAttribute("path") }
        }
    }

    @Test
    fun theAgentSkipsWhatEveryXmlRuleSetExcludes() {
        val sets = excludes("backup_rules.xml") + excludes("data_extraction_rules.xml")
        assertEquals(setOf("full-backup-content", "cloud-backup", "device-transfer"), sets.keys)
        for ((name, paths) in sets) assertEquals(name, RatspeakBackupAgent.EXCLUDED, paths)
    }

    @Test
    fun adoptionsCopyNeverLeavesTheDevice() {
        assertTrue(".ratspeak/backups" in RatspeakBackupAgent.EXCLUDED)
    }
}
