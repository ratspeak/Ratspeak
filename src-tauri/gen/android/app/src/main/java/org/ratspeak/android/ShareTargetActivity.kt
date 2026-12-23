package org.ratspeak.android

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/**
 * Other apps' shares and links land here and reach [MainActivity] with launch
 * flags of our choosing. A caller's own flags (a chooser's CLEAR_TASK) would
 * otherwise replace the running window with a second activity, and a window's
 * process ends with its activity. Only a share's or a link's own parts go on:
 * its action, data, type, ClipData, share extras and read grants.
 */
class ShareTargetActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val source = intent
        val action = source?.action
        if (RatspeakOwnIntents.forwardsAction(action)) {
            val forward = Intent(action).setClass(this, MainActivity::class.java)
            forward.setDataAndType(source.data, source.type)
            forward.clipData = source.clipData
            shareExtras(source)?.let(forward::putExtras)
            forward.flags = Intent.FLAG_ACTIVITY_NEW_TASK or (source.flags and GRANTS)
            try {
                startActivity(forward)
            } catch (_: SecurityException) {
                // The sharing app gave no read access to pass on; the window says it could not read it.
                forward.flags = Intent.FLAG_ACTIVITY_NEW_TASK
                startActivity(forward)
            }
        }
        finish()
    }

    /** A copy of the share's extras without any others; none when they cannot be read. */
    private fun shareExtras(source: Intent): Bundle? = try {
        source.extras?.let { extras ->
            Bundle(extras).apply {
                for (key in extras.keySet()) if (!RatspeakOwnIntents.forwardsExtra(key)) remove(key)
            }
        }
    } catch (_: RuntimeException) {
        null
    }

    private companion object {
        const val GRANTS = Intent.FLAG_GRANT_READ_URI_PERMISSION
    }
}
