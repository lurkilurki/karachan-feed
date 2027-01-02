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
