package org.karafeed

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Bitmap
import android.media.AudioManager
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.JsResult
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.lang.ref.WeakReference
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

private const val START = DeepLinkPolicy.START_URL
private const val HELD_URL = "heldUrl"
private val SITE_ORIGINS = DeepLinkPolicy.SITE_ORIGINS
private const val CRASH_WINDOW_MS = 60_000L
private const val MAX_CRASH_RECREATES = 3
private const val OFFICIAL_CERT_SHA256 = "d820955a1844683932131207f7dc13e6d1fd2764a9dfe55bee9d81d42546b676"

private enum class PendingInstallState {
    NONE,
    FROM_BACKGROUND_DOWNLOAD,
    FROM_PERMISSION_SETTINGS,
}

private fun isSite(uri: Uri): Boolean =
    DeepLinkPolicy.isSiteParts(uri.scheme, uri.host, uri.userInfo, uri.port)

class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var saver: MediaSaver
    private lateinit var frame: FrameLayout
    private val prefs by lazy { getSharedPreferences("settings", MODE_PRIVATE) }

    private val saveToken = UUID.randomUUID().toString()
    private var errorDialog: AlertDialog? = null
    private var updateDialog: AlertDialog? = null
    private var downloadDialog: AlertDialog? = null
    private var pageDialog: AlertDialog? = null
    private var activeJsResultCancel: (() -> Unit)? = null
    private val feedActive = AtomicBoolean(true)
    private val downloadPromptGate = DownloadPromptGate()
    private val jsDialogPolicy = JsDialogPolicy()
    private var pendingInstallApk: java.io.File? = null
    private var pendingInstallState = PendingInstallState.NONE
    private var requiredUpdate: AvailableUpdate? = null
    private var updateDismissedForSession = false
    private var heldUrl: String? = null // waits until no update blocks the app
    private var lastMainFrameUrl: String? = null
    private var lastSystemDark = false
    private var recreateAfterDownload = false
    private var resumed = false
    private val isOfficialBuild by lazy { isOfficialSigningCert() }
    private var backCallback: OnBackInvokedCallback? = null
    private var webDestroyed = false
    private var webViewUnavailable = false
    private val updateCheckRunning = AtomicBoolean(false)
    private val updateDownloadRunning = AtomicBoolean(false)
    private val updateDownloadCancelled = AtomicBoolean(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        setTheme(themeStyleRes())
        super.onCreate(savedInstanceState)
        // Vertical only. Set before the window is shown, and again if a new link arrives.
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        volumeControlStream = AudioManager.STREAM_MUSIC
        lastSystemDark = isSystemDark()
        frame = FrameLayout(this).apply {
            setOnApplyWindowInsetsListener { v, insets ->
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    val bars = insets.getInsets(
                        WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime()
                    )
                    v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                    WindowInsets.CONSUMED
                } else {
                    @Suppress("DEPRECATION")
                    v.setPadding(
                        insets.systemWindowInsetLeft,
                        insets.systemWindowInsetTop,
                        insets.systemWindowInsetRight,
                        insets.systemWindowInsetBottom,
                    )
                    @Suppress("DEPRECATION")
                    insets.consumeSystemWindowInsets()
                }
            }
        }
        setContentView(frame)

        val webViewInit = WebViewHelpers.initializeWebView(
            hasEnabledPackage = {
                val pkg = WebView.getCurrentWebViewPackage()
                pkg != null && pkg.applicationInfo?.enabled != false
            },
            createWebView = { WebView(this) },
            destroyWebView = { it.destroy() },
            // Only a script that runs before the page's own can keep the save token from them, so older WebViews cannot save.
            supportsDocumentStartScript = {
                WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
            },
        )
        val (createdWeb, atDocumentStart) = when (webViewInit) {
            is WebViewInitResult.Ready -> webViewInit.webView to webViewInit.atDocumentStart
            WebViewInitResult.Unavailable -> {
                handleWebViewUnavailable()
                return
            }
        }
        // Android keeps this state when it stops the app in the background, but not after the user closes it.
        val returning = (savedInstanceState != null).toString()
        val feedScript = assets.open("feed.js").bufferedReader().use { it.readText() }
            .replace("@SAVE_TOKEN@", if (atDocumentStart) saveToken else "")
            .replace("@RETURNING@", returning)
            .replace("@SYSTEM_DARK@", isSystemDark().toString())
            .replace("@ORIGINS@", SITE_ORIGINS.joinToString(" "))
        saver = MediaSaver(this, saveToken)
        if (savedInstanceState == null) {
            val appContext = applicationContext
            val localSaver = saver
            val hasPendingUpdate = currentVersionName()?.let { UpdateChecker.getRequiredUpdate(prefs, it) } != null
            Thread({
                localSaver.cleanupOrphans()
                if (!hasPendingUpdate) UpdateInstaller.cleanupOldApks(appContext)
            }, "kara-startup-cleanup").apply {
                isDaemon = true
                start()
            }
        }
        web = createdWeb.apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.safeBrowsingEnabled = true
            settings.setSupportMultipleWindows(false)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                @Suppress("DEPRECATION")
                settings.forceDark = WebSettings.FORCE_DARK_OFF
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                settings.isAlgorithmicDarkeningAllowed = false
            }
            // Without this Android frees the page soon after the app goes to the background.
            setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
            // A long press must not open Android's image menu over the feed.
            isLongClickable = true
            setOnLongClickListener { true }
            addJavascriptInterface(saver, "KaraSaver")
            addJavascriptInterface(Host(), "KaraHost")
            if (atDocumentStart) WebViewCompat.addDocumentStartJavaScript(this, feedScript, SITE_ORIGINS)
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    if (!request.isForMainFrame) return !isSite(request.url)
                    if (isSite(request.url)) return false
                    if (!request.hasGesture()) return true // only a tap may leave the app, never a script by itself
                    val scheme = request.url.scheme?.lowercase(Locale.ROOT)
                    if (scheme == "https" || scheme == "http" || scheme == "mailto" || scheme == "tel") {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, request.url).addCategory(Intent.CATEGORY_BROWSABLE))
                        } catch (_: ActivityNotFoundException) {
                            Toast.makeText(this@MainActivity, "Brak aplikacji do otwarcia linku", Toast.LENGTH_SHORT).show()
                        }
                    }
                    return true
                }

                override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    if (!url.isNullOrEmpty()) lastMainFrameUrl = url
                    saver.cancelActive()
                }

                // For older WebViews. Runs before the site's images load; feed.js itself waits for the HTML and starts only once.
                override fun onPageCommitVisible(view: WebView, url: String?) = startFeed(view, url)

                override fun onPageFinished(view: WebView, url: String?) = startFeed(view, url)

                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (!request.isForMainFrame || isFinishing || isDestroyed) return
                    showLoadError(view, if (isSite(request.url)) request.url.toString() else START, error.description)
                }

                // Without this a bad certificate, such as a hotel's login page or a wrong clock, leaves an empty screen.
                override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                    handler.cancel()
                    val badUrl = error.url ?: return
                    val isMainFrame = view.url.isNullOrEmpty() || view.url == "about:blank" ||
                        view.url == badUrl || lastMainFrameUrl == badUrl
                    if (isMainFrame && isSite(Uri.parse(badUrl))) {
                        showLoadError(view, badUrl, "niezaufany certyfikat; sprawdź logowanie do Wi-Fi oraz datę w telefonie")
                    }
                }

                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    saver.cancelActive()
                    dismissPageDialog()
                    webDestroyed = true
                    frame.removeView(view)
                    view.destroy()
                    when (
                        WebViewHelpers.decideRendererRecovery(
                            isFinishingOrDestroyed = isFinishing || isDestroyed,
                            updateDownloadRunning = updateDownloadRunning.get(),
                            evaluateThrottle = { shouldThrottleRendererRecreate(detail.didCrash()) },
                        )
                    ) {
                        RendererRecoveryAction.IGNORE -> Unit
                        RendererRecoveryAction.DEFER_RECREATE_AFTER_DOWNLOAD -> recreateAfterDownload = true
                        RendererRecoveryAction.SHOW_CRASH_DIALOG -> showRendererCrashDialog()
                        RendererRecoveryAction.RECREATE_NOW -> recreate() // feed.js returns to the saved place
                    }
                    return true
                }

                private fun startFeed(view: WebView, url: String?) {
                    if (!atDocumentStart && !url.isNullOrEmpty() && isSite(Uri.parse(url))) {
                        view.evaluateJavascript(feedScript, null)
                    }
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?,
                ): Boolean {
                    filePathCallback?.onReceiveValue(null)
                    if (isFinishing || isDestroyed) return true
                    val targetUrl = WebViewHelpers.resolveBrowserUrl(webView?.url, lastMainFrameUrl, START)
                    dismissPageDialog()
                    pageDialog = AlertDialog.Builder(this@MainActivity)
                        .setTitle("Wybór pliku niedostępny")
                        .setMessage(
                            "Aplikacja nie obsługuje wysyłania plików na zwykłej stronie. Możesz otworzyć tę stronę w zewnętrznej przeglądarce:\n\n" +
                                WebViewHelpers.formatUrlForDisplay(targetUrl),
                        )
                        .setPositiveButton("Otwórz w przeglądarce") { _, _ ->
                            pageDialog = null
                            openExternalHttpUrl(targetUrl)
                        }
                        .setNegativeButton("Anuluj") { _, _ ->
                            pageDialog = null
                        }
                        .setOnDismissListener { pageDialog = null }
                        .show()
                    return true
                }

                override fun onJsAlert(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean =
                    handleJsDialog(isConfirm = false, url = url, message = message, result = result)

                override fun onJsConfirm(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean =
                    handleJsDialog(isConfirm = true, url = url, message = message, result = result)
            }
            setDownloadListener { url, _, _, _, _ ->
                if (isFinishing || isDestroyed) return@setDownloadListener
                val targetUrl = downloadPromptGate.evaluate(
                    feedActive = feedActive.get(),
                    url = url,
                    dialogShowing = pageDialog?.isShowing == true,
                    nowMs = SystemClock.uptimeMillis(),
                ) ?: return@setDownloadListener
                pageDialog = AlertDialog.Builder(this@MainActivity)
                    .setTitle("Otworzyć pobieranie w przeglądarce?")
                    .setMessage(
                        "Strona chce pobrać plik z adresu:\n\n" +
                            WebViewHelpers.formatUrlForDisplay(targetUrl),
                    )
                    .setPositiveButton("Otwórz w przeglądarce") { _, _ ->
                        pageDialog = null
                        openExternalHttpUrl(targetUrl)
                    }
                    .setNegativeButton("Anuluj") { _, _ ->
                        pageDialog = null
                    }
                    .setOnDismissListener { pageDialog = null }
                    .show()
            }
        }
        frame.addView(web, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT,
        ))
        colorBars()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backCallback = OnBackInvokedCallback { handleBack() }.also {
                onBackInvokedDispatcher.registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    it,
                )
            }
        }
        // After a restart feed.js returns to the saved place; the link that once opened the app is old by then.
        heldUrl = DeepLinkPolicy.resolveInitialHeldUrl(
            hasSavedInstanceState = savedInstanceState != null,
            savedHeldUrl = savedInstanceState?.getString(HELD_URL),
            launchUrl = ::launchUrl,
        )
        val currentVersion = currentVersionName()
        val savedUpdate = if (currentVersion != null) UpdateChecker.getRequiredUpdate(prefs, currentVersion) else null
        requiredUpdate = savedUpdate
        syncPageWithUpdate()
        if (savedUpdate != null && currentVersion != null) showUpdateDialog(currentVersion, savedUpdate)
        checkForUpdates(manual = false) // also after a restart, which drops the result of a check still running
    }

    /** Nothing loads or plays behind an update that cannot be skipped. */
    private fun syncPageWithUpdate() {
        val decision = DeepLinkPolicy.evaluateSyncPageWithUpdate(
            webDestroyed = webDestroyed,
            isMandatoryUpdateBlocking = requiredUpdate != null && isOfficialBuild,
            resumed = resumed,
            heldUrl = heldUrl,
        )
        heldUrl = decision.remainingHeldUrl
        if (decision.pauseWeb) {
            web.onPause()
            return
        }
        if (decision.resumeWeb) web.onResume()
        decision.urlToLoad?.let {
            lastMainFrameUrl = it
            web.loadUrl(it)
        }
    }

    private fun isOfficialSigningCert(): Boolean {
        return try {
            val info = packageManager.getPackageInfo(
                packageName,
                android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES,
            )
            val signingInfo = info.signingInfo ?: return false
            val sigs = if (signingInfo.hasMultipleSigners()) {
                signingInfo.apkContentsSigners
            } else {
                signingInfo.signingCertificateHistory
            }
            if (sigs.isNullOrEmpty()) return false
            val digest = MessageDigest.getInstance("SHA-256")
            sigs.any { sig ->
                val hex = digest.digest(sig.toByteArray()).joinToString("") { "%02x".format(Locale.ROOT, it) }
                hex.equals(OFFICIAL_CERT_SHA256, ignoreCase = true)
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun currentVersionName(): String? = try {
        packageManager.getPackageInfo(packageName, 0).versionName
    } catch (_: Exception) {
        null
    }

    private fun checkForUpdates(manual: Boolean) {
        val currentVersion = currentVersionName() ?: return
        if (!updateCheckRunning.compareAndSet(false, true)) {
            if (manual) Toast.makeText(this, "Sprawdzam aktualizacje…", Toast.LENGTH_SHORT).show()
            return
        }
        if (manual) Toast.makeText(this, "Sprawdzam aktualizacje…", Toast.LENGTH_SHORT).show()
        val appPrefs = prefs
        val checkFlag = updateCheckRunning
        val activityRef = WeakReference(this)
        Thread({
            val result = try {
                UpdateChecker.check(appPrefs, currentVersion, force = manual)
            } finally {
                checkFlag.set(false)
            }
            val act = activityRef.get() ?: return@Thread
            act.runOnUiThread {
                val a = activityRef.get() ?: return@runOnUiThread
                if (a.isFinishing || a.isDestroyed) return@runOnUiThread
                when (result) {
                    is UpdateCheckResult.Available -> {
                        val previous = a.requiredUpdate
                        a.requiredUpdate = result.update
                        a.syncPageWithUpdate()
                        if (previous != null && previous != result.update && a.downloadDialog?.isShowing != true) {
                            a.updateDialog?.dismiss()
                            a.updateDialog = null
                            a.updateDismissedForSession = false
                        }
                        if (manual || !a.updateDismissedForSession) {
                            a.showUpdateDialog(currentVersion, result.update)
                        }
                    }
                    is UpdateCheckResult.UpToDate -> {
                        a.requiredUpdate = null
                        a.syncPageWithUpdate()
                        a.updateDismissedForSession = false
                        a.updateDialog?.dismiss()
                        a.updateDialog = null
                        if (manual) {
                            Toast.makeText(a, "Masz najnowszą wersję (${result.currentVersion})", Toast.LENGTH_SHORT).show()
                        }
                    }
                    is UpdateCheckResult.Failed -> if (manual) {
                        Toast.makeText(a, "Nie udało się sprawdzić aktualizacji (${result.reason})", Toast.LENGTH_SHORT).show()
                    }
                    UpdateCheckResult.Skipped -> Unit
                }
            }
        }, "kara-update-check").apply {
            isDaemon = true
            start()
        }
    }

    private fun showUpdateDialog(currentVersion: String, update: AvailableUpdate) {
        if (isFinishing || isDestroyed || updateDialog?.isShowing == true || downloadDialog?.isShowing == true) return
        val mandatory = isOfficialBuild
        // An update that can wait must not replace the only button that restarts a crashed page or retries a failed load.
        if (!mandatory && errorDialog?.isShowing == true) return
        errorDialog?.dismiss()
        errorDialog = null
        // Android refuses the official APK over a build signed with another key, and in-app download requires SHA-256.
        val canDirectDownload = mandatory && update.apkUrl != null &&
            UpdateChecker.isAllowedApkUrl(update.apkUrl) && !update.apkSha256.isNullOrBlank()
        val builder = AlertDialog.Builder(this)
            .setTitle(if (mandatory) "Wymagana aktualizacja: ${update.version}" else "Dostępna nowa wersja: ${update.version}")
            .setMessage(
                if (mandatory) {
                    if (canDirectDownload) {
                        "Masz wersję $currentVersion. Aby dalej korzystać z aplikacji, musisz zainstalować nową wersję — APK zostanie pobrany bezpośrednio z GitHub Releases."
                    } else {
                        "Masz wersję $currentVersion. Aby dalej korzystać z aplikacji, pobierz i zainstaluj nową wersję z oficjalnej strony GitHub Releases."
                    }
                } else {
                    "Masz wersję $currentVersion (nieoficjalny podpis — aktualizacja wymaga tej samej sygnatury lub reinstalacji)."
                },
            )
            .setPositiveButton(if (canDirectDownload) "Pobierz i zainstaluj" else "Pobierz z GitHuba") { _, _ ->
                updateDialog = null
                if (canDirectDownload) {
                    startUpdateDownload(currentVersion, update)
                } else if (!openReleaseInBrowser(update.releaseUrl)) {
                    showUpdateDialog(currentVersion, update)
                }
            }
        if (mandatory) {
            builder.setNegativeButton("Zamknij aplikację") { _, _ ->
                updateDialog = null
                finish()
            }
            builder.setCancelable(false)
        } else {
            builder.setNegativeButton("Później") { _, _ ->
                updateDialog = null
                updateDismissedForSession = true
            }
            builder.setOnCancelListener {
                updateDialog = null
                updateDismissedForSession = true
            }
        }
        updateDialog = builder.show()
    }

    private fun openExternalHttpUrl(url: String): Boolean {
        val normalized = WebViewHelpers.normalizeExternalHttpsUrl(url) ?: return false
        return try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(normalized)).addCategory(Intent.CATEGORY_BROWSABLE))
            true
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "Brak aplikacji do otwarcia linku", Toast.LENGTH_SHORT).show()
            false
        }
    }

    private fun handleJsDialog(isConfirm: Boolean, url: String?, message: String?, result: JsResult?): Boolean {
        if (result == null) return false
        if (isFinishing || isDestroyed) {
            result.cancel()
            return true
        }
        val decision = jsDialogPolicy.evaluate(
            feedActive = feedActive.get(),
            url = url,
            dialogShowing = pageDialog?.isShowing == true,
            nowMs = SystemClock.uptimeMillis(),
        )
        if (decision == JsDialogDecision.SUPPRESS) {
            if (isConfirm) result.cancel() else result.confirm()
            return true
        }
        var handled = false
        var cancelCallback: (() -> Unit)? = null
        fun finishResult(confirm: Boolean) {
            if (handled) return
            handled = true
            if (activeJsResultCancel === cancelCallback) activeJsResultCancel = null
            if (confirm) result.confirm() else result.cancel()
        }
        cancelCallback = { finishResult(confirm = false) }
        activeJsResultCancel = cancelCallback
        val builder = AlertDialog.Builder(this@MainActivity)
            .setTitle(WebViewHelpers.dialogTitleForUrl(url))
            .setMessage(WebViewHelpers.sanitizeDialogMessage(message))
            .setPositiveButton("OK") { _, _ -> finishResult(confirm = true) }
            .setOnCancelListener { finishResult(confirm = !isConfirm) }
            .setOnDismissListener {
                finishResult(confirm = !isConfirm)
                pageDialog = null
            }
        if (isConfirm) {
            builder.setNegativeButton("Anuluj") { _, _ -> finishResult(confirm = false) }
        }
        if (decision == JsDialogDecision.SHOW_WITH_SUPPRESS_OPTION) {
            builder.setNeutralButton("Nie pokazuj więcej") { _, _ ->
                jsDialogPolicy.suppressForSession()
                finishResult(confirm = !isConfirm)
            }
        }
        pageDialog = builder.show()
        return true
    }

    private fun dismissPageDialog() {
        activeJsResultCancel?.invoke()
        activeJsResultCancel = null
        pageDialog?.dismiss()
        pageDialog = null
    }

    private fun openReleaseInBrowser(url: String): Boolean {
        if (!UpdateChecker.isAllowedReleaseUrl(url)) return false
        return openExternalHttpUrl(url)
    }

    private fun startUpdateDownload(currentVersion: String, update: AvailableUpdate) {
        if (!updateDownloadRunning.compareAndSet(false, true)) return
        updateDownloadCancelled.set(false)
        val pad = (20 * resources.displayMetrics.density).toInt()
        val statusText = TextView(this).apply {
            text = "Pobieranie wersji ${update.version}…"
            setPadding(0, 0, 0, pad / 2)
        }
        val bar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            isIndeterminate = true
        }
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, 0)
            addView(statusText)
            addView(bar)
        }
        downloadDialog = AlertDialog.Builder(this)
            .setTitle("Aktualizacja Karachan")
            .setView(container)
            .setNegativeButton("Zamknij aplikację") { _, _ ->
                updateDownloadCancelled.set(true)
                downloadDialog = null
                finish()
            }
            .setCancelable(false)
            .show()

        val appContext = applicationContext
        val runningFlag = updateDownloadRunning
        val cancelledFlag = updateDownloadCancelled
        val activityRef = WeakReference(this)
        val barRef = WeakReference(bar)
        val statusRef = WeakReference(statusText)
        Thread({
            val result = try {
                UpdateInstaller.downloadAndVerify(
                    context = appContext,
                    update = update,
                    currentVersion = currentVersion,
                    onProgress = { pct ->
                        val act = activityRef.get() ?: return@downloadAndVerify
                        act.runOnUiThread {
                            val a = activityRef.get() ?: return@runOnUiThread
                            if (a.downloadDialog?.isShowing == true) {
                                barRef.get()?.apply {
                                    isIndeterminate = false
                                    progress = pct
                                }
                                statusRef.get()?.text = "Pobieranie wersji ${update.version}: $pct%"
                            }
                        }
                    },
                    isCancelled = { cancelledFlag.get() },
                )
            } finally {
                runningFlag.set(false)
            }
            val act = activityRef.get() ?: return@Thread
            act.runOnUiThread {
                val a = activityRef.get() ?: return@runOnUiThread
                a.downloadDialog?.dismiss()
                a.downloadDialog = null
                if (a.isFinishing || a.isDestroyed) return@runOnUiThread
                when (result) {
                    is UpdateDownloadResult.Ready -> {
                        // Keep recreateAfterDownload until onResume recreates the activity after the installer closes.
                        a.launchPendingApk(currentVersion, update, result.apkFile)
                    }
                    UpdateDownloadResult.Cancelled -> {
                        if (a.recreateAfterDownload) {
                            a.recreateAfterDownload = false
                            a.recreate()
                        }
                    }
                    is UpdateDownloadResult.Failed -> {
                        if (a.recreateAfterDownload) {
                            a.recreateAfterDownload = false
                            Toast.makeText(a, "Nie udało się pobrać aktualizacji (${result.reason})", Toast.LENGTH_LONG).show()
                            a.recreate()
                            return@runOnUiThread
                        }
                        a.errorDialog?.dismiss()
                        a.errorDialog = AlertDialog.Builder(a)
                            .setTitle("Nie udało się pobrać aktualizacji")
                            .setMessage("Powód: ${result.reason}.")
                            .setPositiveButton("Spróbuj ponownie") { _, _ ->
                                a.errorDialog = null
                                a.startUpdateDownload(currentVersion, a.requiredUpdate ?: update)
                            }
                            .setNeutralButton("Otwórz w przeglądarce") { _, _ ->
                                a.errorDialog = null
                                val target = a.requiredUpdate ?: update
                                if (!a.openReleaseInBrowser(target.releaseUrl)) {
                                    a.showUpdateDialog(currentVersion, target)
                                }
                            }
                            .setNegativeButton(if (a.isOfficialBuild) "Zamknij aplikację" else "Zamknij") { _, _ ->
                                a.errorDialog = null
                                if (a.isOfficialBuild) a.finish()
                                else a.updateDismissedForSession = true
                            }
                            .setCancelable(!a.isOfficialBuild)
                            .show()
                    }
                }
            }
        }, "kara-update-download").apply {
            isDaemon = true
            start()
        }
    }

    private fun launchPendingApk(currentVersion: String, update: AvailableUpdate, apkFile: java.io.File) {
        if (!resumed) { // Android ignores a screen opened from the background
            pendingInstallApk = apkFile
            pendingInstallState = PendingInstallState.FROM_BACKGROUND_DOWNLOAD
            return
        }
        when (val result = UpdateInstaller.launchInstaller(this, apkFile, update.apkSha256)) {
            UpdateInstallResult.Launched -> {
                pendingInstallApk = null
                pendingInstallState = PendingInstallState.NONE
            }
            UpdateInstallResult.OpenedSettings -> {
                pendingInstallApk = apkFile
                pendingInstallState = PendingInstallState.FROM_PERMISSION_SETTINGS
                Toast.makeText(
                    this,
                    "Zezwól aplikacji na instalowanie aktualizacji i wróć",
                    Toast.LENGTH_LONG,
                ).show()
            }
            is UpdateInstallResult.Failed -> {
                pendingInstallApk = null
                pendingInstallState = PendingInstallState.NONE
                Toast.makeText(this, result.reason, Toast.LENGTH_LONG).show()
                if (recreateAfterDownload) {
                    recreateAfterDownload = false
                    recreate()
                } else {
                    showUpdateDialog(currentVersion, update)
                }
            }
        }
    }

    /** Launcher opens the board. A karachan.org link from outside opens that exact page. */
    private fun launchUrl(): String {
        val data = intent?.data
        return DeepLinkPolicy.resolveLaunchUrl(
            isActionView = intent?.action == Intent.ACTION_VIEW,
            dataUrl = data?.toString(),
            dataIsSite = data != null && isSite(data),
        )
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        val data = intent.data
        val decision = DeepLinkPolicy.evaluateNewIntent(
            isActionView = intent.action == Intent.ACTION_VIEW,
            dataUrl = data?.toString(),
            dataIsSite = data != null && isSite(data),
            webViewUnavailable = webViewUnavailable,
            isFinishingOrDestroyed = isFinishing || isDestroyed,
            webDestroyed = webDestroyed,
            isMandatoryUpdateBlocking = isOfficialBuild && requiredUpdate != null,
            updateDownloadRunning = updateDownloadRunning.get(),
            hasPendingInstall = pendingInstallState != PendingInstallState.NONE,
            errorDialogShowing = errorDialog?.isShowing == true,
        )
        if (!decision.accept) return
        if (decision.dismissErrorDialog) {
            errorDialog?.dismiss()
            errorDialog = null
        }
        heldUrl = decision.newHeldUrl // after a crash the next activity opens it
        if (decision.shouldRecreateNow) {
            if (decision.clearRecreateAfterDownload) recreateAfterDownload = false
            recreate()
            return
        }
        if (decision.shouldSyncPageWithUpdate) syncPageWithUpdate()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(HELD_URL, heldUrl)
    }

    private fun showLoadError(view: WebView, retryUrl: String, reason: CharSequence) {
        if (isFinishing || isDestroyed || (isOfficialBuild && requiredUpdate != null) || errorDialog?.isShowing == true) return
        updateDialog?.dismiss()
        updateDialog = null
        errorDialog = AlertDialog.Builder(this)
            .setMessage("Nie udało się połączyć z karachan.org ($reason).")
            .setPositiveButton("Spróbuj ponownie") { _, _ ->
                errorDialog = null
                if (!webDestroyed && !isFinishing && !isDestroyed) {
                    lastMainFrameUrl = retryUrl
                    view.loadUrl(retryUrl)
                }
            }
            .setNegativeButton("Zamknij") { _, _ ->
                errorDialog = null
                finish()
            }
            .setCancelable(false)
            .show()
    }

    private fun shouldThrottleRendererRecreate(didCrash: Boolean): Boolean =
        WebViewHelpers.recordRendererTermination(
            prefs = prefs,
            didCrash = didCrash,
            currentBootCount = Settings.Global.getInt(contentResolver, Settings.Global.BOOT_COUNT, -1),
            nowElapsedMs = SystemClock.elapsedRealtime(),
            windowMs = CRASH_WINDOW_MS,
            maxRecreates = MAX_CRASH_RECREATES,
        )

    private fun handleWebViewUnavailable() {
        webDestroyed = true
        webViewUnavailable = true
        colorBars()
        showWebViewUnavailableDialog()
    }

    private fun showWebViewUnavailableDialog() {
        if (isFinishing || isDestroyed || errorDialog?.isShowing == true) return
        errorDialog = AlertDialog.Builder(this)
            .setTitle("Android System WebView niedostępny")
            .setMessage(
                "Nie można uruchomić silnika przeglądarki — Android System WebView może być wyłączony lub właśnie się aktualizuje. " +
                    "Włącz albo zaktualizuj Android System WebView w Sklepie Play i spróbuj ponownie.",
            )
            .setPositiveButton("Otwórz w Sklepie Play") { _, _ ->
                errorDialog = null
                openWebViewInPlayStore()
            }
            .setNeutralButton("Spróbuj ponownie") { _, _ ->
                errorDialog = null
                recreate()
            }
            .setNegativeButton("Zamknij") { _, _ ->
                errorDialog = null
                finish()
            }
            .setCancelable(false)
            .show()
    }

    private fun openWebViewInPlayStore() {
        val marketIntent = Intent(
            Intent.ACTION_VIEW,
            Uri.parse("market://details?id=com.google.android.webview"),
        ).addCategory(Intent.CATEGORY_BROWSABLE)
        try {
            startActivity(marketIntent)
        } catch (_: ActivityNotFoundException) {
            openExternalHttpUrl("https://play.google.com/store/apps/details?id=com.google.android.webview")
        }
    }

    private fun showRendererCrashDialog() {
        if (isFinishing || isDestroyed) return
        errorDialog?.dismiss()
        errorDialog = AlertDialog.Builder(this)
            .setMessage("Silnik przeglądarki wielokrotnie się zawiesił.")
            .setPositiveButton("Uruchom ponownie") { _, _ ->
                WebViewHelpers.clearRendererCrashHistory(prefs)
                errorDialog = null
                recreate()
            }
            .setNegativeButton("Zamknij") { _, _ ->
                errorDialog = null
                finish()
            }
            .setCancelable(false)
            .show()
    }

    private fun isSystemDark(): Boolean =
        (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    private fun resolvedTheme(): String = when (prefs.getString("theme", null)) {
        "stars" -> "stars"
        "roach-dark" -> "roach-dark"
        "roach" -> "roach"
        else -> if (isSystemDark()) "roach-dark" else "roach"
    }

    private fun themeStyleRes(): Int = when (resolvedTheme()) {
        "stars" -> R.style.Theme_KaraFeed_Stars
        "roach-dark" -> R.style.Theme_KaraFeed_RoachDark
        else -> R.style.Theme_KaraFeed_Roach
    }

    /** Colours the areas around the page: behind the status and navigation bars, and while a page loads. */
    @Suppress("DEPRECATION") // the replacements do not exist on every supported version
    private fun colorBars() {
        val active = resolvedTheme()
        val isDark = active != "roach"
        setTheme(themeStyleRes()) // for dialogs opened from now on
        val color = getColor(when (active) {
            "stars" -> R.color.stars_bg
            "roach-dark" -> R.color.roach_dark_bg
            else -> R.color.roach_bg
        })
        frame.setBackgroundColor(color)
        if (!webDestroyed && ::web.isInitialized) web.setBackgroundColor(color)
        window.decorView.setBackgroundColor(color)
        // Android 15 and later ignore these and show the window background instead.
        window.statusBarColor = color
        window.navigationBarColor = color
        window.isNavigationBarContrastEnforced = false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val darkIcons = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(if (isDark) 0 else darkIcons, darkIcons)
        } else {
            @Suppress("DEPRECATION")
            val darkIcons = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
            val others = window.decorView.systemUiVisibility and darkIcons.inv()
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = if (isDark) others else others or darkIcons
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val dark = isSystemDark()
        if (dark == lastSystemDark) return
        lastSystemDark = dark
        if (webDestroyed) return
        colorBars()
        web.evaluateJavascript("dispatchEvent(new Event('karaSystemTheme'))", null) // feed.js asks isSystemDark again
    }

    private fun handleBack() {
        if (webDestroyed) {
            moveTaskToBack(true)
            return
        }
        when {
            web.canGoBack() -> web.goBack()
            // WebView skips a panel that opened without a touch, such as the thread of a link; the page can still close it.
            else -> web.evaluateJavascript("(history.state && history.state.layer) ? (history.back(), 1) : 0") { closed ->
                if (!isFinishing && !isDestroyed && closed != "1") moveTaskToBack(true)
            }
        }
    }

    /** Page-driven vibration, confirmation, theme, updates, and link settings. Same token rule as MediaSaver. */
    inner class Host {
        private val bridge = HostBridge(
            expectedToken = saveToken,
            nowMs = { SystemClock.uptimeMillis() },
            isSystemDarkProvider = { this@MainActivity.isSystemDark() },
            onHaptic = {
                runOnUiThread {
                    if (webDestroyed || isFinishing || isDestroyed) return@runOnUiThread
                    web.performHapticFeedback(HapticFeedbackConstants.CONTEXT_CLICK)
                }
            },
            onToast = { clean ->
                runOnUiThread {
                    if (!isFinishing && !isDestroyed) {
                        Toast.makeText(this@MainActivity, clean, Toast.LENGTH_SHORT).show()
                    }
                }
            },
            onSetTheme = { clean ->
                runOnUiThread {
                    if (webDestroyed || isFinishing || isDestroyed) return@runOnUiThread
                    val prev = prefs.getString("theme", "auto")
                    if (prev == clean) return@runOnUiThread
                    prefs.edit().putString("theme", clean).apply()
                    colorBars()
                }
            },
            onCheckUpdates = {
                runOnUiThread {
                    if (!isFinishing && !isDestroyed) checkForUpdates(manual = true)
                }
            },
            onOpenLinkSettings = {
                val action = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS
                } else {
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS
                }
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    try {
                        startActivity(Intent(action, Uri.parse("package:$packageName")))
                    } catch (_: ActivityNotFoundException) {
                        Toast.makeText(this@MainActivity, "Brak tego ekranu w ustawieniach telefonu", Toast.LENGTH_SHORT).show()
                    }
                }
            },
            onSetFeedActive = { active -> feedActive.set(active) },
        )

        @JavascriptInterface
        fun haptic(token: String?) = bridge.haptic(token)

        @JavascriptInterface
        fun toast(token: String?, message: String?) = bridge.toast(token, message)

        @JavascriptInterface
        fun setTheme(token: String?, name: String?) = bridge.setTheme(token, name)

        @JavascriptInterface
        fun isSystemDark(token: String?): Boolean = bridge.isSystemDark(token)

        @JavascriptInterface
        fun checkUpdates(token: String?) = bridge.checkUpdates(token)

        /** Android 12+ sends site links to the browser until the user allows them here; only the site's owner could verify them. */
        @JavascriptInterface
        fun openLinkSettings(token: String?) = bridge.openLinkSettings(token)

        @JavascriptInterface
        fun setFeedActive(token: String?, active: Boolean) = bridge.setFeedActive(token, active)
    }

    override fun onPause() {
        resumed = false
        if (!webDestroyed) {
            web.onPause()
            // Cookies are written lazily; this keeps the accepted terms and browser check for the next launch.
            try {
                CookieManager.getInstance().flush()
            } catch (t: Throwable) {
                if (WebViewHelpers.isFatalError(t)) throw t
                // WebView package may be mid-update or disabled
            }
        }
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        resumed = true
        if (webViewUnavailable) {
            showWebViewUnavailableDialog()
            return
        }
        val req = requiredUpdate
        val currentVersion = currentVersionName()
        val installState = pendingInstallState
        if (installState != PendingInstallState.NONE) {
            pendingInstallState = PendingInstallState.NONE
            val pending = pendingInstallApk
            val canProceed = when (installState) {
                PendingInstallState.FROM_BACKGROUND_DOWNLOAD -> true
                PendingInstallState.FROM_PERMISSION_SETTINGS -> packageManager.canRequestPackageInstalls()
                PendingInstallState.NONE -> false
            }
            if (pending != null && pending.exists() && canProceed && req != null && currentVersion != null) {
                launchPendingApk(currentVersion, req, pending)
                return
            }
            pendingInstallApk = null
        }
        if (recreateAfterDownload && !updateDownloadRunning.get()) {
            recreateAfterDownload = false
            recreate()
            return
        }
        syncPageWithUpdate()
        if (isOfficialBuild && req != null && !updateDownloadRunning.get() &&
            updateDialog?.isShowing != true && downloadDialog?.isShowing != true && errorDialog?.isShowing != true
        ) {
            if (currentVersion != null && UpdateChecker.isNewer(req.version, currentVersion)) {
                showUpdateDialog(currentVersion, req)
            } else {
                requiredUpdate = null
                UpdateChecker.clearRequiredUpdate(prefs)
                syncPageWithUpdate()
            }
        }
    }

    override fun onDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backCallback?.let {
                onBackInvokedDispatcher.unregisterOnBackInvokedCallback(it)
                backCallback = null
            }
        }
        updateDownloadCancelled.set(true)
        downloadDialog?.dismiss()
        downloadDialog = null
        errorDialog?.dismiss()
        errorDialog = null
        updateDialog?.dismiss()
        updateDialog = null
        dismissPageDialog()
        if (::saver.isInitialized) saver.abandon()
        if (!webDestroyed && ::web.isInitialized) {
            webDestroyed = true
            web.stopLoading()
            web.removeJavascriptInterface("KaraSaver")
            web.removeJavascriptInterface("KaraHost")
            frame.removeView(web)
            web.destroy()
        }
        super.onDestroy()
    }

    @SuppressLint("GestureBackNavigation")
    @Deprecated("Used only on API 29-32; API 33+ uses OnBackInvokedCallback")
    override fun onBackPressed() {
        handleBack()
    }
}
