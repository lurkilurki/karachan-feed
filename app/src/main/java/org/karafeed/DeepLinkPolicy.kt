package org.karafeed

import java.net.URI
import java.util.Locale

internal data class NewIntentDecision(
    val accept: Boolean,
    val dismissErrorDialog: Boolean = false,
    val newHeldUrl: String? = null,
    val shouldRecreateNow: Boolean = false,
    val clearRecreateAfterDownload: Boolean = false,
    val shouldSyncPageWithUpdate: Boolean = false,
)

internal data class SyncPageDecision(
    val pauseWeb: Boolean = false,
    val resumeWeb: Boolean = false,
    val urlToLoad: String? = null,
    val remainingHeldUrl: String? = null,
)

internal object DeepLinkPolicy {
    const val START_URL = "https://karachan.org/s/"
    val SITE_ORIGINS = setOf("https://karachan.org", "https://www.karachan.org")

    fun isSiteParts(scheme: String?, host: String?, userInfo: String?, port: Int): Boolean {
        val normalizedScheme = scheme?.lowercase(Locale.ROOT) ?: return false
        val normalizedHost = host?.lowercase(Locale.ROOT) ?: return false
        if (userInfo != null) return false
        return (port == -1 || port == 443) && "$normalizedScheme://$normalizedHost" in SITE_ORIGINS
    }

    fun isSiteUri(uri: URI): Boolean = isSiteParts(uri.scheme, uri.host, uri.rawUserInfo, uri.port)

    fun isSite(url: String?): Boolean {
        if (url.isNullOrEmpty()) return false
        return try {
            isSiteUri(URI(url))
        } catch (_: Exception) {
            false
        }
    }

    fun isAllowedOrigin(origin: String?): Boolean = origin != null && origin in SITE_ORIGINS

    fun resolveLaunchUrl(
        isActionView: Boolean,
        dataUrl: String?,
        dataIsSite: Boolean,
    ): String {
        if (!isActionView || dataUrl == null) return START_URL
        return if (dataIsSite) dataUrl else START_URL
    }

    fun resolveInitialHeldUrl(
        hasSavedInstanceState: Boolean,
        savedHeldUrl: String?,
        launchUrl: () -> String,
    ): String {
        if (!hasSavedInstanceState) return launchUrl()
        return if (isSite(savedHeldUrl)) savedHeldUrl!! else START_URL
    }

    fun evaluateNewIntent(
        isActionView: Boolean,
        dataUrl: String?,
        dataIsSite: Boolean,
        webViewUnavailable: Boolean,
        isFinishingOrDestroyed: Boolean,
        webDestroyed: Boolean,
        isMandatoryUpdateBlocking: Boolean,
        updateDownloadRunning: Boolean,
        hasPendingInstall: Boolean,
        errorDialogShowing: Boolean,
    ): NewIntentDecision {
        if (!isActionView || dataUrl == null) return NewIntentDecision(accept = false)
        if (webViewUnavailable || !dataIsSite || isFinishingOrDestroyed) return NewIntentDecision(accept = false)
        val dismissError = !webDestroyed && !isMandatoryUpdateBlocking
        val recreateNow = webDestroyed && !updateDownloadRunning && !hasPendingInstall && !errorDialogShowing
        return NewIntentDecision(
            accept = true,
            dismissErrorDialog = dismissError,
            newHeldUrl = dataUrl,
            shouldRecreateNow = recreateNow,
            clearRecreateAfterDownload = recreateNow,
            shouldSyncPageWithUpdate = !recreateNow,
        )
    }

    fun evaluateSyncPageWithUpdate(
        webDestroyed: Boolean,
        isMandatoryUpdateBlocking: Boolean,
        resumed: Boolean,
        heldUrl: String?,
    ): SyncPageDecision {
        if (webDestroyed) return SyncPageDecision(remainingHeldUrl = heldUrl)
        if (isMandatoryUpdateBlocking) {
            return SyncPageDecision(pauseWeb = true, remainingHeldUrl = heldUrl)
        }
        return SyncPageDecision(
            resumeWeb = resumed,
            urlToLoad = heldUrl,
            remainingHeldUrl = null,
        )
    }
}
