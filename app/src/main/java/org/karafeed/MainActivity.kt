package org.karafeed

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.media.AudioManager
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.view.WindowInsets
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import java.util.Locale
import java.util.UUID

private const val START = "https://karachan.org/s/"
private const val SITE_ORIGIN = "https://karachan.org"
private const val CRASH_WINDOW_MS = 60_000L
private const val MAX_CRASH_RECREATES = 3

/** Page colour of each theme in feed.js, for the status and navigation bars. All are dark, so the bar icons stay white. */
private val THEMES = mapOf(
    "stars" to Color.BLACK,
    "drive" to 0xFF130C33.toInt(),
    "dark_roach" to 0xFF000112.toInt(),
)

private fun isSite(uri: Uri): Boolean {
    val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return false
    val host = uri.host?.lowercase(Locale.ROOT) ?: return false
    if (uri.userInfo != null) return false
    return scheme == "https" && (host == "karachan.org" || host == "www.karachan.org")
}

class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var saver: MediaSaver
    private lateinit var frame: FrameLayout
    private lateinit var feedTemplate: String
    private val prefs by lazy { getSharedPreferences("settings", MODE_PRIVATE) }

    private val saveToken = UUID.randomUUID().toString()
    private var errorDialog: AlertDialog? = null
    private var backCallback: OnBackInvokedCallback? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        volumeControlStream = AudioManager.STREAM_MUSIC
        feedTemplate = assets.open("feed.js").bufferedReader().use { it.readText() }
        // Android keeps this state when it stops the app in the background, but not after the user closes it.
        val returning = (savedInstanceState != null).toString()
        saver = MediaSaver(this, saveToken)

        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.safeBrowsingEnabled = true
            settings.setSupportMultipleWindows(false)
            // Without this Android frees the page soon after the app goes to the background.
            setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
            addJavascriptInterface(saver, "KaraSaver")
            addJavascriptInterface(Theme(), "KaraTheme")
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    if (!request.isForMainFrame || isSite(request.url)) return false
                    val scheme = request.url.scheme?.lowercase(Locale.ROOT)
                    if (scheme == "https" || scheme == "http" || scheme == "mailto" || scheme == "tel") {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, request.url))
                        } catch (_: ActivityNotFoundException) {
                            Toast.makeText(this@MainActivity, "Brak aplikacji do otwarcia linku", Toast.LENGTH_SHORT).show()
                        }
                    }
                    return true
                }

                override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    saver.cancelActive()
                }

                // Runs before the site's images load; feed.js itself waits for the HTML and starts only once.
                override fun onPageCommitVisible(view: WebView, url: String) = startFeed(view, url, returning)

                override fun onPageFinished(view: WebView, url: String) = startFeed(view, url, returning)

                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (!request.isForMainFrame || isFinishing || isDestroyed) return
                    showLoadError(view, if (isSite(request.url)) request.url.toString() else START, error.description)
                }

                // Without this a bad certificate, such as a hotel's login page or a wrong clock, leaves an empty screen.
                override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                    handler.cancel()
                    if (isSite(Uri.parse(error.url))) {
                        showLoadError(view, START, "niezaufany certyfikat; sprawdź logowanie do Wi-Fi oraz datę w telefonie")
                    }
                }

                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    frame.removeView(view)
                    view.destroy()
                    if (shouldThrottleRendererRecreate(detail.didCrash())) {
                        showRendererCrashDialog()
                    } else {
                        recreate() // feed.js returns to the saved place
                    }
                    return true
                }

                private fun startFeed(view: WebView, url: String, returningFlag: String) {
                    val uri = Uri.parse(url)
                    if (!isSite(uri)) return
                    val script = feedTemplate
                        .replace("@SAVE_TOKEN@", saveToken)
                        .replace("@RETURNING@", returningFlag)
                        .replace("@ORIGIN@", SITE_ORIGIN)
                        .replace("@THEME@", theme())
                    view.evaluateJavascript(script, null)
                }
            }
        }
        frame = FrameLayout(this).apply {
            addView(web, FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            ))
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
        applyTheme()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backCallback = OnBackInvokedCallback { handleBack() }.also {
                onBackInvokedDispatcher.registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    it,
                )
            }
        }
        web.loadUrl(START)
    }

    private fun showLoadError(view: WebView, retryUrl: String, reason: CharSequence) {
        if (isFinishing || isDestroyed || errorDialog?.isShowing == true) return
        errorDialog = AlertDialog.Builder(this)
            .setMessage("Nie udało się połączyć z karachan.org ($reason).")
            .setPositiveButton("Spróbuj ponownie") { _, _ ->
                errorDialog = null
                view.loadUrl(retryUrl)
            }
            .setNegativeButton("Zamknij") { _, _ ->
                errorDialog = null
                finish()
            }
            .setCancelable(false)
            .show()
    }

    private fun shouldThrottleRendererRecreate(didCrash: Boolean): Boolean {
        val now = System.currentTimeMillis()
        val key = if (didCrash) "renderer_crashes" else "renderer_kills"
        val limit = if (didCrash) MAX_CRASH_RECREATES else MAX_CRASH_RECREATES + 1
        val recent = prefs.getString(key, "")
            .orEmpty()
            .split(',')
            .mapNotNull { it.toLongOrNull() }
            .filter { now - it in 0..CRASH_WINDOW_MS } + now
        prefs.edit().putString(key, recent.takeLast(limit + 1).joinToString(",")).apply()
        return recent.size >= limit
    }

    private fun showRendererCrashDialog() {
        if (isFinishing || isDestroyed) return
        errorDialog?.dismiss()
        errorDialog = AlertDialog.Builder(this)
            .setMessage("Silnik przeglądarki wielokrotnie się zawiesił.")
            .setPositiveButton("Uruchom ponownie") { _, _ ->
                prefs.edit().remove("renderer_crashes").remove("renderer_kills").apply()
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

    private fun theme() = prefs.getString("theme", null)?.takeIf { it in THEMES } ?: "stars"

    /** Colours the areas around the page: behind the status and navigation bars, and while a page loads. */
    @Suppress("DEPRECATION") // the replacements do not exist on every supported version
    private fun applyTheme() {
        val color = THEMES.getValue(theme())
        frame.setBackgroundColor(color)
        web.setBackgroundColor(color)
        window.decorView.setBackgroundColor(color)
        // Android 15 and later ignore these and show the window background instead.
        window.statusBarColor = color
        window.navigationBarColor = color
    }

    private fun handleBack() {
        when {
            web.canGoBack() -> web.goBack()
            else -> moveTaskToBack(true)
        }
    }

    inner class Theme {
        @JavascriptInterface
        fun setTheme(name: String) {
            if (name !in THEMES) return
            prefs.edit().putString("theme", name).apply()
            runOnUiThread {
                if (!isFinishing && !isDestroyed) applyTheme()
            }
        }
    }

    override fun onPause() {
        web.onPause()
        // Cookies are written lazily; this keeps the accepted terms and browser check for the next launch.
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
    }

    override fun onDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backCallback?.let {
                onBackInvokedDispatcher.unregisterOnBackInvokedCallback(it)
                backCallback = null
            }
        }
        errorDialog?.dismiss()
        errorDialog = null
        saver.abandon()
        frame.removeView(web)
        web.destroy()
        super.onDestroy()
    }

    @Deprecated("Used only on API 29-32; API 33+ uses OnBackInvokedCallback")
    override fun onBackPressed() {
        handleBack()
    }
}
