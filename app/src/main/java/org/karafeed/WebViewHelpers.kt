package org.karafeed

import java.net.URI
import java.util.Locale

internal data class CrashThrottleResult(
    val updatedTimestamps: String,
    val shouldThrottle: Boolean,
    val bootChanged: Boolean,
)

internal object WebViewHelpers {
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

    fun isExternalHttpUrl(url: String?): Boolean {
        val trimmed = url?.trim()
        if (trimmed.isNullOrEmpty()) return false
        return try {
            val uri = URI(trimmed)
            val scheme = uri.scheme?.lowercase(Locale.ROOT)
            (scheme == "http" || scheme == "https") && !uri.host.isNullOrBlank()
        } catch (_: Exception) {
            false
        }
    }

    fun resolveBrowserUrl(currentUrl: String?, fallbackUrl: String?, defaultUrl: String): String = when {
        isExternalHttpUrl(currentUrl) -> currentUrl!!.trim()
        isExternalHttpUrl(fallbackUrl) -> fallbackUrl!!.trim()
        else -> defaultUrl
    }

    fun dialogTitleForUrl(url: String?): String {
        val trimmed = url?.trim()
        if (!trimmed.isNullOrEmpty()) {
            try {
                val uri = URI(trimmed)
                val scheme = uri.scheme?.lowercase(Locale.ROOT)
                val host = uri.host?.lowercase(Locale.ROOT)
                if ((scheme == "http" || scheme == "https") && !host.isNullOrBlank()) {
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
