package org.karafeed

import android.content.SharedPreferences
import java.net.URI
import java.util.Locale

internal data class CrashThrottleResult(
    val updatedTimestamps: String,
    val shouldThrottle: Boolean,
    val bootChanged: Boolean,
)

internal enum class RendererRecoveryAction {
    IGNORE,
    DEFER_RECREATE_AFTER_DOWNLOAD,
    SHOW_CRASH_DIALOG,
    RECREATE_NOW,
}

internal object WebViewHelpers {
    const val PREF_RENDERER_CRASHES = "renderer_crashes"
    const val PREF_RENDERER_KILLS = "renderer_kills"
    const val PREF_RENDERER_BOOT_COUNT = "renderer_boot_count"

    fun evaluateCrashThrottle(
        savedTimestamps: String?,
        savedBootCount: Int,
        currentBootCount: Int,
        nowElapsedMs: Long,
        windowMs: Long,
        maxRecreates: Int,
    ): CrashThrottleResult {
        val bootChanged = currentBootCount >= 0 && savedBootCount != currentBootCount
        val previous = if (bootChanged) {
            emptyList()
        } else {
            savedTimestamps
                .orEmpty()
                .split(',')
                .mapNotNull { it.toLongOrNull() }
                .filter { nowElapsedMs - it in 0..windowMs }
        }
        val recent = previous + nowElapsedMs
        return CrashThrottleResult(
            updatedTimestamps = recent.takeLast(maxRecreates + 1).joinToString(","),
            shouldThrottle = recent.size > maxRecreates,
            bootChanged = bootChanged,
        )
    }

    fun recordRendererTermination(
        prefs: SharedPreferences,
        didCrash: Boolean,
        currentBootCount: Int,
        nowElapsedMs: Long,
        windowMs: Long,
        maxRecreates: Int,
    ): Boolean {
        val key = if (didCrash) PREF_RENDERER_CRASHES else PREF_RENDERER_KILLS
        val otherKey = if (didCrash) PREF_RENDERER_KILLS else PREF_RENDERER_CRASHES
        val savedBoot = prefs.getInt(PREF_RENDERER_BOOT_COUNT, -1)
        val result = evaluateCrashThrottle(
            savedTimestamps = prefs.getString(key, ""),
            savedBootCount = savedBoot,
            currentBootCount = currentBootCount,
            nowElapsedMs = nowElapsedMs,
            windowMs = windowMs,
            maxRecreates = maxRecreates,
        )
        val editor = prefs.edit().putString(key, result.updatedTimestamps)
        if (result.bootChanged) {
            editor.remove(otherKey).putInt(PREF_RENDERER_BOOT_COUNT, currentBootCount)
        }
        editor.apply()
        return result.shouldThrottle
    }

    fun clearRendererCrashHistory(prefs: SharedPreferences) {
        prefs.edit().remove(PREF_RENDERER_CRASHES).remove(PREF_RENDERER_KILLS).apply()
    }

    fun decideRendererRecovery(
        isFinishingOrDestroyed: Boolean,
        updateDownloadRunning: Boolean,
        evaluateThrottle: () -> Boolean,
    ): RendererRecoveryAction = when {
        isFinishingOrDestroyed -> RendererRecoveryAction.IGNORE
        updateDownloadRunning -> RendererRecoveryAction.DEFER_RECREATE_AFTER_DOWNLOAD
        evaluateThrottle() -> RendererRecoveryAction.SHOW_CRASH_DIALOG
        else -> RendererRecoveryAction.RECREATE_NOW
    }

    /**
     * Validates an external HTTPS URL and rebuilds it from parsed URI parts so the browser
     * receives a normalized string without userInfo, control characters, or parser discrepancies.
     */
    fun normalizeExternalHttpsUrl(url: String?): String? {
        val trimmed = url?.trim()
        if (trimmed.isNullOrEmpty()) return null
        if (trimmed.any { it.isISOControl() || it.isWhitespace() }) return null
        return try {
            val uri = URI(trimmed)
            val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return null
            if (scheme != "https") return null
            if (uri.rawUserInfo != null) return null
            val host = uri.host?.lowercase(Locale.ROOT)
            if (host.isNullOrBlank()) return null
            val port = uri.port
            if (port != -1 && port !in 1..65535) return null
            val normalizedPort = if (port == 443) -1 else port
            val rebuilt = StringBuilder("https://").append(host)
            if (normalizedPort != -1) rebuilt.append(':').append(normalizedPort)
            val rawPath = uri.rawPath.orEmpty()
            if (rawPath.isNotEmpty()) {
                if (!rawPath.startsWith("/")) return null
                rebuilt.append(rawPath)
            }
            if (uri.rawQuery != null) rebuilt.append('?').append(uri.rawQuery)
            if (uri.rawFragment != null) rebuilt.append('#').append(uri.rawFragment)
            val verified = URI(rebuilt.toString())
            if (verified.scheme != "https" || verified.rawUserInfo != null || verified.host != host) return null
            verified.toASCIIString()
        } catch (_: Exception) {
            null
        }
    }

    fun isExternalHttpUrl(url: String?): Boolean = normalizeExternalHttpsUrl(url) != null

    fun resolveBrowserUrl(currentUrl: String?, fallbackUrl: String?, defaultUrl: String): String {
        for (candidate in arrayOf(currentUrl, fallbackUrl)) {
            val normalized = normalizeExternalHttpsUrl(candidate)
            if (normalized != null && DeepLinkPolicy.isSite(normalized)) return normalized
        }
        return defaultUrl
    }

    fun formatUrlForDisplay(url: String, maxLength: Int = 120): String {
        val trimmed = url.trim()
        return if (trimmed.length <= maxLength) trimmed else trimmed.take(maxLength) + "…"
    }

    fun dialogTitleForUrl(url: String?): String {
        val trimmed = url?.trim()
        if (!trimmed.isNullOrEmpty()) {
            try {
                val uri = URI(trimmed)
                val scheme = uri.scheme?.lowercase(Locale.ROOT)
                val host = uri.host?.lowercase(Locale.ROOT)
                if ((scheme == "http" || scheme == "https") && uri.rawUserInfo == null && !host.isNullOrBlank()) {
                    return host.take(64)
                }
            } catch (_: Exception) {
                // fall through to generic title
            }
        }
        return "Komunikat strony"
    }

    fun sanitizeDialogMessage(message: String?, maxLength: Int = 500): String {
        if (message.isNullOrBlank()) return ""
        val normalized = message.replace("\r\n", "\n").replace("\r", "\n").trim()
        return if (normalized.length <= maxLength) normalized else normalized.take(maxLength) + "…"
    }
}
