package org.ratspeak.android

import org.ratspeak.core.client.RatspeakProfileBackupAgent

/** Ratspeak's backup, for the profile its own host keeps: the profile's rule over `res/xml/backup_rules.xml`'s excludes. */
class RatspeakBackupAgent : RatspeakProfileBackupAgent() {
    override val excluded = EXCLUDED

    companion object {
        val EXCLUDED = listOf("shared_prefs/shared_instance_credentials.xml", ".ratspeak/backups")
    }
}
