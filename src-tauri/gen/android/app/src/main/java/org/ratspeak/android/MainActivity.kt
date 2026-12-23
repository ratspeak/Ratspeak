package org.ratspeak.android

import android.Manifest
import android.app.Activity
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import androidx.core.graphics.Insets
import androidx.core.graphics.toColorInt
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream

/**
 * Ratspeak's window. Ratspeak Core is its own app: this window
 * starts its service unless the user stopped it and reaches the host over
 * the connection [RatspeakHostClient] hands over, and it is the host's audio
 * device for calls and voice messages ([RatspeakAudioDevice]).
 */
class MainActivity : TauriActivity() {
    companion object {
        private const val NOTIFICATION_PERMISSION_REQUEST_CODE = 1002
        private const val MEDIA_PERMISSION_REQUEST_CODE = 1003
    }

    private var webViewRef: WebView? = null
    private var webViewNativeReady = false
    private var appBackCallback: OnBackPressedCallback? = null
    private val handler = Handler(Looper.getMainLooper())
    // Read by the page through the bridge, off the main thread.
    @Volatile private var pendingTop = 0
    @Volatile private var pendingBottom = 0
    private var injectedTop = -1
    private var injectedBottom = -1
    private var pendingNotificationRoute: String? = null
    private var shareIntakeId: String? = null
    private var notificationRouteDelivery = 0L
    private var notificationRouteRetry: Runnable? = null
    private var pendingIdentityExport: PendingIdentityExport? = null
    private var pendingGenericFileSave: PendingFileSave? = null
    private var pendingMediaRequestId: String? = null
    private var pendingMediaRequestAudio = false
    private var pendingMediaRequestCamera = false

    private data class PendingIdentityExport(val fileName: String, val bytes: ByteArray)
    private data class PendingFileSave(
        val requestId: String,
        val fileName: String,
        val bytes: ByteArray?,
        val privateFile: File?,
        val mimeType: String
    )

    private val identityDocumentLauncher: ActivityResultLauncher<Intent> =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            handleIdentityBackupDocumentResult(result.resultCode, result.data)
        }

    private val genericFileDocumentLauncher: ActivityResultLauncher<Intent> =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            handleGenericFileDocumentResult(result.resultCode, result.data)
        }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        // Voice messages play in the page without a gesture.
        webView.settings.mediaPlaybackRequiresUserGesture = false
        webViewRef = webView
        webViewNativeReady = false
        installAppBackNavigation()
        webView.addJavascriptInterface(MessengerBridge(), "RatspeakAndroid")
        // Inject any insets that arrived before WebView was ready
        injectInsets(force = true)
        // Re-inject periodically to survive page navigation (loading -> dashboard)
        var count = 0
        handler.postDelayed(object : Runnable {
            override fun run() {
                if (count < 5) {
                    injectInsets(force = true)
                    count++
                    handler.postDelayed(this, 2000)
                }
            }
        }, 2000)
        startThemePolling()
        deliverPendingNotificationRoute()
    }

    override fun onWebViewReady(webView: WebView) {
        super.onWebViewReady(webView)
        if (webViewRef !== webView || isDestroyed || isFinishing) return
        webViewNativeReady = true
        // A reloaded page starts without the insets the dedupe last sent.
        injectInsets(force = true)
        deliverPendingNotificationRoute()
    }

    private fun installAppBackNavigation() {
        if (appBackCallback != null) return
        val callback = object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                dispatchBackToWebView()
            }
        }
        appBackCallback = callback
        onBackPressedDispatcher.addCallback(this, callback)
    }

    private fun dispatchBackToWebView() {
        val webView = webViewRef
        if (webView == null) {
            continueSystemBack()
            return
        }

        webView.evaluateJavascript(
            """
            (function() {
              try {
                return !!(window.RS &&
                  typeof window.RS.handleAndroidBack === 'function' &&
                  window.RS.handleAndroidBack());
              } catch (e) {
                return false;
              }
            })();
            """.trimIndent()
        ) { rawResult ->
            if (rawResult == "true") return@evaluateJavascript
            continueSystemBack()
        }
    }

    private fun continueSystemBack() {
        val callback = appBackCallback
        callback?.isEnabled = false
        try {
            onBackPressedDispatcher.onBackPressed()
        } finally {
            callback?.isEnabled = true
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        RatspeakUiBridge.initialize(applicationContext)
        RatspeakAudioDevice.initialize(applicationContext)
        RatspeakTextShares.initialize(applicationContext)
        RatspeakStandalone.attach(applicationContext)
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        // A retained Rust plugin is already loaded when Android creates a new
        // Activity for this ACTION_VIEW. Its one-time load hook will not read
        // the new Intent; the native inbox coalesces any cold-start duplicate.
        if (intent?.action == Intent.ACTION_VIEW || intent?.action == "org.chromium.arc.intent.action.VIEW") {
            app.tauri.plugin.PluginManager.onNewIntent(intent)
        }
        RatspeakMessengerBridge.attach(this)
        pendingNotificationRoute = savedInstanceState?.getString("ratspeak.pending_notification_route")

        handleNavigateIntent(intent)
        shareIntakeId = RatspeakTextShares.receive(intent, savedInstanceState?.getString("ratspeak.text_share_id"))

        // Match splash background to OS theme preference
        val isDarkMode = (resources.configuration.uiMode and
            android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
            android.content.res.Configuration.UI_MODE_NIGHT_YES
        val bgColor = if (isDarkMode) "#252A34" else "#ECEFF4"
        window.decorView.setBackgroundColor(bgColor.toColorInt())

        setTransparentSystemBars()

        // Set initial bar icon appearance based on OS theme
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !isDarkMode
            isAppearanceLightNavigationBars = !isDarkMode
        }

        ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content)) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime()) && ime.bottom > 0

            // Padding alone resizes WebView; a passed-on IME inset makes M139+ shrink it twice.
            view.setPadding(bars.left, 0, bars.right, ime.bottom)

            // Convert physical pixels to CSS pixels (dp)
            val density = view.resources.displayMetrics.density
            pendingTop = Math.round(bars.top / density)
            // The keyboard covers the navigation bar, so its inset no longer applies.
            pendingBottom = if (imeVisible) 0 else Math.round(bars.bottom / density)
            injectInsets()

            WindowInsetsCompat.Builder(insets)
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                .build()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleNavigateIntent(intent)
        shareIntakeId = RatspeakTextShares.receive(intent)
    }

    override fun onStart() {
        super.onStart()
        RatspeakUiBridge.windowStarted()
        // Ratspeak Core starts from `android_client.rs`, off this thread, and only once it is set up.
    }

    override fun onStop() {
        RatspeakUiBridge.windowStopped()
        super.onStop()
    }

    @Suppress("OVERRIDE_DEPRECATION", "DEPRECATION")
    override fun startActivityForResult(intent: Intent, requestCode: Int, options: Bundle?) {
        super.startActivityForResult(intent, requestCode, options)
        RatspeakUiBridge.windowPicking(true)
    }

    override fun onResume() {
        super.onResume()
        RatspeakUiBridge.windowPicking(false)
        deliverPendingNotificationRoute()
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        // UI_HIDDEN (20) is a lifecycle edge, not memory pressure; treating
        // it as pressure would cancel staging while the system picker opens.
        RatspeakWindowPolicy.attachmentMemoryPressure(level)?.let { critical ->
            releaseAttachmentMemory(critical)
            if (critical) RatspeakStandalone.memoryPressure()
        }
    }

    override fun onLowMemory() {
        super.onLowMemory()
        releaseAttachmentMemory(true)
    }

    /** This window's own process is short of memory: the page lets go of attachment bytes. */
    private fun releaseAttachmentMemory(critical: Boolean) {
        handler.post {
            webViewRef?.evaluateJavascript(
                "if(typeof window._rsAttachmentMemoryPressure==='function')window._rsAttachmentMemoryPressure($critical);",
                null,
            )
        }
    }

    @Suppress("DEPRECATION")
    private fun setTransparentSystemBars() {
        // Both bars transparent; WebView CSS renders the safe areas.
        window.statusBarColor = android.graphics.Color.TRANSPARENT
        window.navigationBarColor = android.graphics.Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }
    }

    private fun applySystemBarColorMode(mode: String) {
        if (mode != "light" && mode != "dark") return
        val isLight = mode == "light"
        handler.post {
            WindowCompat.getInsetsController(window, window.decorView).apply {
                isAppearanceLightStatusBars = isLight
                isAppearanceLightNavigationBars = isLight
            }
        }
    }

    override fun onDestroy() {
        notificationRouteDelivery++
        notificationRouteRetry?.let(handler::removeCallbacks)
        notificationRouteRetry = null
        RatspeakMessengerBridge.detach(this)
        handler.removeCallbacksAndMessages(null)
        webViewRef?.removeJavascriptInterface("RatspeakAndroid")
        webViewRef = null
        webViewNativeReady = false
        super.onDestroy()
        RatspeakUiBridge.windowDestroyed(this)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        shareIntakeId?.let { outState.putString("ratspeak.text_share_id", it) }
        pendingNotificationRoute?.let { outState.putString("ratspeak.pending_notification_route", it) }
        super.onSaveInstanceState(outState)
    }

    /** Only this app's own alerts open a call or a route; any other app's intent opens the window as it is. */
    private fun handleNavigateIntent(intent: Intent?) {
        if (!RatspeakOwnIntents.fromOwnAlert(intent)) return
        if (handleCallIntent(intent)) return
        RatspeakNotifications.routeFromIntent(intent)?.let { route ->
            // Consume only the validated private route. Configuration recreation
            // restores undelivered work from saved state, never replays a tap.
            intent?.removeExtra(RatspeakNotifications.ROUTE_EXTRA)
            pendingNotificationRoute = route
            deliverPendingNotificationRoute()
        }
    }

    private fun deliverPendingNotificationRoute() {
        if (!webViewNativeReady) return
        val route = pendingNotificationRoute ?: return
        val webView = webViewRef ?: return
        notificationRouteRetry?.let(handler::removeCallbacks)
        val delivery = ++notificationRouteDelivery
        val deadline = android.os.SystemClock.uptimeMillis() + 30_000L
        val routeJs = org.json.JSONObject.quote(route)
        val attempt = object : Runnable {
            override fun run() {
                if (delivery != notificationRouteDelivery || isDestroyed ||
                    webViewRef !== webView || pendingNotificationRoute != route
                ) return
                val remaining = deadline - android.os.SystemClock.uptimeMillis()
                val js = "(function(){if(typeof _receiveAndroidNotificationRoute!=='function')return false;" +
                    "return _receiveAndroidNotificationRoute($routeJs,'$delivery',${remaining.coerceAtLeast(0)});})()"
                webView.evaluateJavascript(js) { acknowledged ->
                    if (delivery != notificationRouteDelivery || isDestroyed ||
                        webViewRef !== webView || pendingNotificationRoute != route
                    ) return@evaluateJavascript
                    if (acknowledged == "true") {
                        pendingNotificationRoute = null
                        notificationRouteRetry = null
                    } else if (android.os.SystemClock.uptimeMillis() < deadline) {
                        handler.postDelayed(this, 100)
                    } else {
                        // Keep the route for the next resume/WebView attachment,
                        // without retaining a forever-running readiness poll.
                        notificationRouteRetry = null
                        Log.w("Ratspeak", "Notification route is waiting for the dashboard")
                    }
                }
            }
        }
        notificationRouteRetry = attempt
        handler.post(attempt)
    }

    // Root --sat/--sab writes restyle the page; setPadding re-dispatches identical insets.
    private fun injectInsets(force: Boolean = false) {
        val webView = webViewRef ?: return
        if (!force && pendingTop == injectedTop && pendingBottom == injectedBottom) return
        injectedTop = pendingTop
        injectedBottom = pendingBottom
        // A document still loading has no root yet; the page's ready edge injects again.
        webView.evaluateJavascript(
            "(function(r){if(!r)return;" +
            "r.style.setProperty('--sat','${pendingTop}px');" +
            "r.style.setProperty('--sab','${pendingBottom}px');})(document.documentElement);",
            null
        )
    }

    /**
     * Poll the WebView's data-theme attribute and update system bar icon colors.
     * Runs every 3s for 30s after page load as an initialization fallback.
     * Later user changes arrive immediately through setColorMode().
     */
    private fun startThemePolling() {
        var pollCount = 0
        val maxPolls = 10
        handler.postDelayed(object : Runnable {
            override fun run() {
                if (pollCount >= maxPolls) return
                pollCount++
                webViewRef?.evaluateJavascript(
                    "(function(){return document.documentElement.getAttribute('data-theme')||''})()"
                ) { value ->
                    // evaluateJavascript returns JSON-quoted string e.g. "\"dark\""
                    val theme = value?.trim()?.removeSurrounding("\"") ?: ""
                    applySystemBarColorMode(theme)
                }
                handler.postDelayed(this, 3000)
            }
        }, 3000)
    }

    private fun getMediaPermissions(audio: Boolean, camera: Boolean): Array<String> {
        val permissions = mutableListOf<String>()
        if (camera) permissions.add(Manifest.permission.CAMERA)
        if (audio) permissions.add(Manifest.permission.RECORD_AUDIO)
        return permissions.toTypedArray()
    }

    private fun hasMediaPermissions(audio: Boolean, camera: Boolean): Boolean {
        val permissions = getMediaPermissions(audio, camera)
        if (permissions.isEmpty()) return true
        return permissions.all {
            ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED
        }
    }

    private fun isKnownGoogleWebViewPackage(packageName: String): Boolean {
        return when (packageName.lowercase()) {
            "com.google.android.webview",
            "com.android.chrome",
            "com.chrome.beta",
            "com.chrome.dev",
            "com.chrome.canary" -> true
            else -> false
        }
    }

    private fun packageLabel(packageName: String): String {
        return try {
            val appInfo = packageManager.getApplicationInfo(packageName, 0)
            packageManager.getApplicationLabel(appInfo).toString()
        } catch (_: Throwable) {
            ""
        }
    }

    private fun buildQrScannerEnvironment(): String {
        val webViewPackageInfo = try {
            WebViewCompat.getCurrentWebViewPackage(this)
        } catch (_: Throwable) {
            null
        }
        val webViewPackage = webViewPackageInfo?.packageName ?: ""
        val gmsLabel = packageLabel("com.google.android.gms")
        val microGDetected = gmsLabel.contains("microg", ignoreCase = true)
        val preferLive = isKnownGoogleWebViewPackage(webViewPackage) && !microGDetected
        val reason = when {
            microGDetected -> "microg"
            webViewPackage.isBlank() -> "unknown_webview"
            preferLive -> "google_webview"
            else -> "non_google_webview"
        }
        return JSONObject().apply {
            put("platform", "android")
            put("webview_package", webViewPackage)
            put("webview_version", webViewPackageInfo?.versionName ?: "")
            put("microg_detected", microGDetected)
            put("prefer_live_scanner", preferLive)
            put("reason", reason)
        }.toString()
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == MEDIA_PERMISSION_REQUEST_CODE) {
            val requestId = pendingMediaRequestId ?: ""
            val audio = pendingMediaRequestAudio
            val camera = pendingMediaRequestCamera
            pendingMediaRequestId = null
            pendingMediaRequestAudio = false
            pendingMediaRequestCamera = false
            val granted = grantResults.isNotEmpty() && grantResults.all {
                it == PackageManager.PERMISSION_GRANTED
            }
            dispatchMediaPermissionResult(requestId, audio, camera, granted, null)
        } else if (requestCode == NOTIFICATION_PERMISSION_REQUEST_CODE) {
            handler.post {
                webViewRef?.evaluateJavascript(
                    "document.dispatchEvent(new CustomEvent('rs-notification-permission-changed'));",
                    null,
                )
            }
        }
    }

    /** Volume keys adjust the stream a call's sound is on while it rings or runs. */
    private fun applyCallVolumeStream(stream: String) {
        val target = when (stream) {
            "ring" -> AudioManager.STREAM_RING
            "call" -> AudioManager.STREAM_VOICE_CALL
            else -> AudioManager.USE_DEFAULT_STREAM_TYPE
        }
        handler.post { volumeControlStream = target }
    }

    private fun sanitizeIdentityDocumentFileName(name: String): String {
        return name
            .replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001F]"), "_")
            .trim()
            .ifEmpty { "identity" }
    }

    private fun launchIdentityDocumentSave(fileName: String, bytes: ByteArray, mimeType: String?) {
        handler.post {
            try {
                pendingIdentityExport = PendingIdentityExport(fileName, bytes)
                val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = mimeType?.takeIf { it.isNotBlank() } ?: "application/octet-stream"
                    putExtra(Intent.EXTRA_TITLE, fileName)
                }
                identityDocumentLauncher.launch(intent)
            } catch (_: ActivityNotFoundException) {
                pendingIdentityExport = null
                dispatchIdentityExportResult(false, null, "No file picker available on this device")
            } catch (e: Throwable) {
                pendingIdentityExport = null
                dispatchIdentityExportResult(
                    false,
                    null,
                    e.message ?: "Unable to open save picker"
                )
            }
        }
    }

    private fun handleIdentityBackupDocumentResult(resultCode: Int, data: Intent?) {
        val pending = pendingIdentityExport
        pendingIdentityExport = null

        if (resultCode != Activity.RESULT_OK) {
            dispatchIdentityExportResult(false, null, "Export cancelled")
            return
        }

        val uri = data?.data
        if (pending == null || uri == null) {
            dispatchIdentityExportResult(false, null, "No save destination selected")
            return
        }

        Thread({
            try {
                val stream = contentResolver.openOutputStream(uri)
                    ?: throw IllegalStateException("Could not open selected destination")
                stream.use { it.write(pending.bytes) }
                dispatchIdentityExportResult(true, uri.toString(), null)
            } catch (e: Throwable) {
                dispatchIdentityExportResult(
                    false,
                    null,
                    e.message ?: "Failed to write identity backup"
                )
            }
        }, "identity-backup-export").start()
    }

    private fun dispatchIdentityExportResult(success: Boolean, uri: String?, error: String?) {
        val json = JSONObject().apply {
            put("success", success)
            if (uri != null) put("uri", uri)
            if (error != null) put("error", error)
        }
        handler.post {
            webViewRef?.evaluateJavascript(
                "if(typeof window._onAndroidIdentityExportResult==='function')window._onAndroidIdentityExportResult($json);",
                null
            )
        }
    }

    private fun sanitizeDownloadFileName(name: String, mimeType: String): String {
        val cleaned = sanitizeIdentityDocumentFileName(name)
        if (cleaned.contains('.') && cleaned.substringAfterLast('.').length in 1..8) {
            return cleaned
        }
        val ext = when (mimeType.lowercase()) {
            "image/jpeg", "image/jpg" -> "jpg"
            "image/png" -> "png"
            "image/gif" -> "gif"
            "image/webp" -> "webp"
            "image/heic" -> "heic"
            "image/heif" -> "heif"
            "image/bmp" -> "bmp"
            "application/pdf" -> "pdf"
            "text/plain" -> "txt"
            "text/csv" -> "csv"
            "application/json" -> "json"
            "application/zip" -> "zip"
            else -> ""
        }
        return if (ext.isNotEmpty()) "$cleaned.$ext" else cleaned
    }

    private fun launchGenericFileSave(
        requestId: String,
        fileName: String,
        bytes: ByteArray,
        mimeType: String
    ) {
        val safeName = sanitizeDownloadFileName(fileName, mimeType)
        handler.post {
            try {
                pendingGenericFileSave = PendingFileSave(requestId, safeName, bytes, null, mimeType)
                val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = mimeType.takeIf { it.isNotBlank() } ?: "application/octet-stream"
                    putExtra(Intent.EXTRA_TITLE, safeName)
                }
                genericFileDocumentLauncher.launch(intent)
            } catch (_: ActivityNotFoundException) {
                pendingGenericFileSave = null
                dispatchFileSaveResult(requestId, false, null, "No file picker available on this device")
            } catch (e: Throwable) {
                pendingGenericFileSave = null
                dispatchFileSaveResult(requestId, false, null, e.message ?: "Unable to open save picker")
            }
        }
    }

    private fun handleGenericFileDocumentResult(resultCode: Int, data: Intent?) {
        val pending = pendingGenericFileSave
        pendingGenericFileSave = null

        if (pending == null) return
        if (resultCode != Activity.RESULT_OK) {
            dispatchFileSaveResult(pending.requestId, false, null, "Save cancelled")
            return
        }

        val uri = data?.data
        if (uri == null) {
            dispatchFileSaveResult(pending.requestId, false, null, "No save destination selected")
            return
        }

        Thread({
            try {
                val stream = contentResolver.openOutputStream(uri)
                    ?: throw IllegalStateException("Could not open selected destination")
                stream.use { output ->
                    val bytes = pending.bytes
                    if (bytes != null) {
                        output.write(bytes)
                    } else {
                        FileInputStream(pending.privateFile ?: error("Private file is unavailable"))
                            .use { input -> input.copyTo(output, 64 * 1024) }
                    }
                }
                dispatchFileSaveResult(pending.requestId, true, uri.toString(), null)
            } catch (e: Throwable) {
                dispatchFileSaveResult(
                    pending.requestId,
                    false,
                    null,
                    e.message ?: "Failed to save file"
                )
            }
        }, "ratspeak-file-save").start()
    }

    private fun saveImageToMediaStore(
        requestId: String,
        fileName: String,
        bytes: ByteArray,
        mimeType: String
    ) {
        val safeName = sanitizeDownloadFileName(fileName, mimeType)
        Thread({
            var uri: Uri? = null
            try {
                val collection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                } else {
                    MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                }
                val values = ContentValues().apply {
                    put(MediaStore.Images.Media.DISPLAY_NAME, safeName)
                    put(MediaStore.Images.Media.MIME_TYPE, mimeType.takeIf { it.isNotBlank() } ?: "image/png")
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Ratspeak")
                        put(MediaStore.Images.Media.IS_PENDING, 1)
                    }
                }
                uri = contentResolver.insert(collection, values)
                    ?: throw IllegalStateException("Could not create image in Photos")
                val stream = contentResolver.openOutputStream(uri)
                    ?: throw IllegalStateException("Could not open image destination")
                stream.use { it.write(bytes) }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val done = ContentValues().apply {
                        put(MediaStore.Images.Media.IS_PENDING, 0)
                    }
                    contentResolver.update(uri, done, null, null)
                }
                dispatchFileSaveResult(requestId, true, uri.toString(), null)
            } catch (e: Throwable) {
                if (uri != null) {
                    try { contentResolver.delete(uri, null, null) } catch (_: Throwable) {}
                }
                dispatchFileSaveResult(
                    requestId,
                    false,
                    null,
                    e.message ?: "Failed to save image"
                )
            }
        }, "ratspeak-photo-save").start()
    }

    internal fun onSaveStoredFile(
        privatePath: String,
        fileName: String,
        mimeType: String,
        preferPhotos: Boolean,
        requestId: String,
    ): Boolean {
        if (!Regex("^[A-Za-z0-9._-]{1,128}$").matches(requestId)) return false
        if (mimeType.length > 200 || mimeType.any { it < ' ' }) return false
        val source = try { File(privatePath).canonicalFile } catch (_: Throwable) { return false }
        // The shell stages a file the host streamed in this process's cache/exports.
        val privateRoot = try { File(cacheDir, "exports").canonicalFile } catch (_: Throwable) { return false }
        val privatePrefix = privateRoot.path + File.separator
        if (!source.isFile || !source.path.startsWith(privatePrefix)) return false
        val safeName = sanitizeDownloadFileName(fileName, mimeType)
        if (preferPhotos && mimeType.startsWith("image/", ignoreCase = true)) {
            saveStoredImageToMediaStore(requestId, safeName, source, mimeType)
        } else {
            launchGenericStoredFileSave(requestId, safeName, source, mimeType)
        }
        return true
    }

    private fun launchGenericStoredFileSave(
        requestId: String,
        fileName: String,
        source: File,
        mimeType: String,
    ) {
        handler.post {
            try {
                pendingGenericFileSave = PendingFileSave(requestId, fileName, null, source, mimeType)
                val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = mimeType.takeIf { it.isNotBlank() } ?: "application/octet-stream"
                    putExtra(Intent.EXTRA_TITLE, fileName)
                }
                genericFileDocumentLauncher.launch(intent)
            } catch (_: ActivityNotFoundException) {
                pendingGenericFileSave = null
                dispatchFileSaveResult(requestId, false, null, "No file picker available on this device")
            } catch (_: Throwable) {
                pendingGenericFileSave = null
                dispatchFileSaveResult(requestId, false, null, "Unable to open save picker")
            }
        }
    }

    private fun saveStoredImageToMediaStore(
        requestId: String,
        fileName: String,
        source: File,
        mimeType: String,
    ) {
        Thread({
            var uri: Uri? = null
            try {
                val collection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                } else {
                    MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                }
                val values = ContentValues().apply {
                    put(MediaStore.Images.Media.DISPLAY_NAME, fileName)
                    put(MediaStore.Images.Media.MIME_TYPE, mimeType)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Ratspeak")
                        put(MediaStore.Images.Media.IS_PENDING, 1)
                    }
                }
                uri = contentResolver.insert(collection, values)
                    ?: throw IllegalStateException("Could not create image in Photos")
                contentResolver.openOutputStream(uri)?.use { output ->
                    FileInputStream(source).use { input -> input.copyTo(output, 64 * 1024) }
                } ?: throw IllegalStateException("Could not open image destination")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val done = ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }
                    contentResolver.update(uri, done, null, null)
                }
                dispatchFileSaveResult(requestId, true, uri.toString(), null)
            } catch (_: Throwable) {
                if (uri != null) try { contentResolver.delete(uri, null, null) } catch (_: Throwable) {}
                dispatchFileSaveResult(requestId, false, null, "Failed to save image")
            }
        }, "ratspeak-photo-stream-save").start()
    }

    private fun dispatchFileSaveResult(
        requestId: String,
        success: Boolean,
        uri: String?,
        error: String?
    ) {
        val json = JSONObject().apply {
            put("request_id", requestId)
            put("success", success)
            if (uri != null) put("uri", uri)
            if (error != null) put("error", error)
        }
        handler.post {
            webViewRef?.evaluateJavascript(
                "if(typeof window._onAndroidFileSaveResult==='function')window._onAndroidFileSaveResult($json);",
                null
            )
        }
    }

    private fun networkAppDownloadUrl(): String {
        val installer = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                packageManager.getInstallSourceInfo(packageName).installingPackageName
            } else {
                @Suppress("DEPRECATION")
                packageManager.getInstallerPackageName(packageName)
            }
        } catch (_: Throwable) {
            null
        }
        return RatspeakWindowPolicy.networkDownloadUrl(installer)
    }

    /**
     * The call notification's Answer, full-screen intent or tap: this window
     * shows over the lock screen and turns the screen on while the page's call screen shows, the page opens
     * the call (`lxst:`) or answers it (`answer:`), and an answer starts the call service at once.
     */
    private fun handleCallIntent(intent: Intent?): Boolean {
        val (link, answer) = RatspeakCallNotifications.callFromIntent(intent) ?: return false
        intent?.removeExtra(RatspeakCallNotifications.EXTRA_LINK)
        overLockScreen(true)
        if (answer) RatspeakCallService.update(applicationContext, RatspeakCallService.Call(link, null, null, true, null))
        pendingNotificationRoute = (if (answer) "answer:" else "lxst:") + link
        deliverPendingNotificationRoute()
        return true
    }

    private fun overLockScreen(shown: Boolean) {
        setShowWhenLocked(shown)
        setTurnScreenOn(shown)
    }

    /** Android 14 grants the lock-screen ring only to calling and alarm apps; the person may withhold it. */
    private fun fullScreenCallsAllowed(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE ||
            getSystemService(NotificationManager::class.java).canUseFullScreenIntent()

    /** The page's window.RatspeakAndroid: what this window asks of Android itself. */
    inner class MessengerBridge {
        /** The system bars' insets in CSS px, "top,bottom": a reload drops the injected ones, so the page asks. */
        @JavascriptInterface
        fun insets(): String = "$pendingTop,$pendingBottom"


        /** The page's call screen shows a ringing or live call: over the lock screen while it does. */
        @JavascriptInterface
        fun callScreenShown(shown: Boolean) {
            handler.post { if (!isDestroyed) overLockScreen(shown) }
        }

        /**
         * The page's call, for the call service's notification and Core-Telecom: `link`, `name`, `address`,
         * `incoming`, `since`, the host's `muted` and `ending` once this person ended it; empty once it ended.
         */
        @JavascriptInterface
        fun callState(state: String) {
            val call = try {
                if (state.isEmpty()) {
                    null
                } else {
                    val json = JSONObject(state)
                    val link = json.optString("link").takeIf { Regex("^[0-9a-f]{32}$").matches(it) }
                    val address = json.optString("address").takeIf { Regex("^[0-9a-f]{32}$").matches(it) }
                    RatspeakCallService.Call(
                        link,
                        json.optString("name").take(64).ifBlank { null },
                        address,
                        json.optBoolean("incoming"),
                        json.optLong("since").takeIf { it > 0 },
                        json.optBoolean("muted"),
                        json.optBoolean("ending"),
                    )
                }
            } catch (_: Exception) {
                return
            }
            RatspeakCallService.update(applicationContext, call)
        }

        /** Settings › Notifications asks for the lock-screen ring while Android withholds it. */
        @JavascriptInterface
        fun fullScreenCallsAllowed(): Boolean = this@MainActivity.fullScreenCallsAllowed()

        @JavascriptInterface
        fun openFullScreenCallSettings(): Boolean {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return false
            return try {
                startActivity(
                    Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, "package:$packageName".toUri()),
                )
                true
            } catch (_: ActivityNotFoundException) {
                false
            }
        }

        @JavascriptInterface
        fun setColorMode(mode: String) {
            applySystemBarColorMode(mode)
        }

        @JavascriptInterface
        fun networkAppDownloadUrl(): String = this@MainActivity.networkAppDownloadUrl()


        @JavascriptInterface
        fun saveIdentityDocument(fileName: String, dataBase64: String, mimeType: String) {
            val safeName = sanitizeIdentityDocumentFileName(fileName)
            val bytes = try {
                Base64.decode(dataBase64, Base64.DEFAULT)
            } catch (_: Throwable) {
                dispatchIdentityExportResult(false, null, "Invalid identity export data")
                return
            }

            launchIdentityDocumentSave(safeName, bytes, mimeType)
        }

        @JavascriptInterface
        fun saveFileDocument(
            fileName: String,
            dataBase64: String,
            mimeType: String,
            requestId: String
        ) {
            val bytes = try {
                Base64.decode(dataBase64, Base64.DEFAULT)
            } catch (_: Throwable) {
                dispatchFileSaveResult(requestId, false, null, "Invalid file data")
                return
            }
            launchGenericFileSave(
                requestId,
                fileName,
                bytes,
                mimeType.ifBlank { "application/octet-stream" }
            )
        }

        /** Android's share sheet for a PNG the page made (a contact or room QR). */
        @JavascriptInterface
        fun shareImage(fileName: String, dataBase64: String, title: String): Boolean {
            val bytes = try {
                Base64.decode(dataBase64, Base64.DEFAULT)
            } catch (_: Throwable) {
                return false
            }
            val safeName = fileName.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "ratspeak-qr.png" }
            return try {
                val dir = File(cacheDir, "shared-images").apply { mkdirs() }
                dir.listFiles()?.forEach { it.delete() }
                val file = File(dir, safeName).apply { writeBytes(bytes) }
                val uri = androidx.core.content.FileProvider.getUriForFile(
                    this@MainActivity,
                    "$packageName.fileprovider",
                    file,
                )
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = "image/png"
                    putExtra(Intent.EXTRA_STREAM, uri)
                    putExtra(Intent.EXTRA_TITLE, title)
                    clipData = android.content.ClipData.newRawUri(title, uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                runOnUiThread { startActivity(Intent.createChooser(send, title)) }
                true
            } catch (_: Throwable) {
                false
            }
        }

        @JavascriptInterface
        fun saveImageToPhotos(
            fileName: String,
            dataBase64: String,
            mimeType: String,
            requestId: String
        ) {
            val bytes = try {
                Base64.decode(dataBase64, Base64.DEFAULT)
            } catch (_: Throwable) {
                dispatchFileSaveResult(requestId, false, null, "Invalid image data")
                return
            }
            saveImageToMediaStore(
                requestId,
                fileName,
                bytes,
                mimeType.takeIf { it.startsWith("image/", ignoreCase = true) } ?: "image/png"
            )
        }

        @JavascriptInterface
        fun openExternalUrl(url: String): Boolean {
            val parsed = try { url.trim().toUri() } catch (_: Throwable) { return false }
            val scheme = parsed.scheme?.lowercase() ?: return false
            if (scheme != "http" && scheme != "https") return false
            val intent = Intent(Intent.ACTION_VIEW, parsed).apply {
                addCategory(Intent.CATEGORY_BROWSABLE)
            }
            return try {
                startActivity(intent)
                true
            } catch (_: Throwable) {
                false
            }
        }

        @JavascriptInterface
        fun openSupportEmail(subject: String, body: String): Boolean {
            val cleanSubject = subject.trim()
            if (cleanSubject.isEmpty() || cleanSubject.length > 180 || body.length > 8_000) {
                return false
            }
            if (cleanSubject.any { it == '\r' || it == '\n' || it == '\u0000' } || body.contains('\u0000')) {
                return false
            }
            val uri = "mailto:mail@ratspeak.org".toUri().buildUpon()
                .appendQueryParameter("subject", cleanSubject)
                .appendQueryParameter("body", body)
                .build()
            val intent = Intent(Intent.ACTION_SENDTO, uri)
            return try {
                startActivity(intent)
                true
            } catch (_: ActivityNotFoundException) {
                false
            } catch (_: Throwable) {
                false
            }
        }


        @JavascriptInterface
        fun hasMediaPermissions(audio: Boolean, camera: Boolean): Boolean {
            return this@MainActivity.hasMediaPermissions(audio, camera)
        }


        @JavascriptInterface
        fun notificationDashboardReady() {
            // Document readiness can follow a same-WebView unlock/setup reload.
            // This only retries a native-owned, already validated pending tap.
            handler.post {
                if (!isDestroyed && !isFinishing) deliverPendingNotificationRoute()
            }
        }

        @JavascriptInterface
        fun notificationAuthorizationStatus(): String {
            val status = RatspeakUiBridge.notificationAuthorizationStatus()
            if (status != "denied" || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                return status
            }
            val asked = getSharedPreferences("ratspeak_mobile_permissions", Context.MODE_PRIVATE)
                .getBoolean("notifications_requested", false)
            return if (asked) "denied" else "prompt"
        }

        @JavascriptInterface
        fun openNotificationSettings(): Boolean {
            return RatspeakUiBridge.openNotificationSettings()
        }

        @JavascriptInterface
        fun openAppPermissionSettings(): Boolean {
            return RatspeakUiBridge.openAppPermissionSettings()
        }

        @JavascriptInterface
        fun requestNotificationPermission() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.POST_NOTIFICATIONS,
                ) == PackageManager.PERMISSION_GRANTED
            ) return
            handler.post {
                getSharedPreferences("ratspeak_mobile_permissions", Context.MODE_PRIVATE)
                    .edit { putBoolean("notifications_requested", true) }
                ActivityCompat.requestPermissions(
                    this@MainActivity,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    NOTIFICATION_PERMISSION_REQUEST_CODE,
                )
            }
        }

        /** "ring", "call" or "default": the stream the volume keys adjust. */
        @JavascriptInterface
        fun setCallVolumeStream(stream: String) {
            applyCallVolumeStream(stream)
        }

        @JavascriptInterface
        fun requestMediaPermissions(audio: Boolean, camera: Boolean, requestId: String) {
            val permissions = getMediaPermissions(audio, camera)
            if (permissions.isEmpty() || this@MainActivity.hasMediaPermissions(audio, camera)) {
                dispatchMediaPermissionResult(requestId, audio, camera, true, null)
                return
            }
            handler.post {
                pendingMediaRequestId = requestId
                pendingMediaRequestAudio = audio
                pendingMediaRequestCamera = camera
                ActivityCompat.requestPermissions(
                    this@MainActivity,
                    permissions,
                    MEDIA_PERMISSION_REQUEST_CODE
                )
            }
        }

        @JavascriptInterface
        fun getQrScannerEnvironment(): String {
            return this@MainActivity.buildQrScannerEnvironment()
        }

    }

    private fun dispatchMediaPermissionResult(
        requestId: String,
        audio: Boolean,
        camera: Boolean,
        granted: Boolean,
        error: String?
    ) {
        val json = JSONObject().apply {
            put("request_id", requestId)
            put("audio", audio)
            put("camera", camera)
            put("granted", granted)
            if (error != null) put("error", error)
        }
        handler.post {
            webViewRef?.evaluateJavascript(
                "if(typeof window._onAndroidMediaPermissionResult==='function')window._onAndroidMediaPermissionResult($json);",
                null
            )
        }
    }
}
