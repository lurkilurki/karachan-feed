package org.karafeed

import android.content.SharedPreferences
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.util.Locale

data class AvailableUpdate(
    val version: String,
    val releaseUrl: String,
)

/**
 * Checks the repository's latest GitHub Release in native code (never inside the WebView).
 * Opens the validated HTTPS release URL in the browser instead of requesting install permissions.
 */
object UpdateChecker {
    private const val REPO_PATH = "lurkilurki/karachan-feed"
    private const val LATEST_API_URL = "https://api.github.com/repos/$REPO_PATH/releases/latest"
    private const val RELEASES_PREFIX = "https://github.com/$REPO_PATH/releases/"
    private const val CHECK_INTERVAL_MS = 6L * 60L * 60L * 1000L
    private const val TIMEOUT_MS = 5_000
    private const val MAX_RESPONSE_BYTES = 128 * 1024

    private const val KEY_LAST_CHECK = "update_last_check_ms"
    private const val KEY_SKIPPED_VERSION = "update_skipped_version"

    private val VERSION_PATTERN = Regex("^(\\d+(?:\\.\\d+){0,3})$")
    private val RELEASE_PATH_PATTERN = Regex("^/$REPO_PATH/releases/(?:latest|tag/[A-Za-z0-9._-]+)$")

    fun normalizeVersion(raw: String?): String? {
        val cleaned = raw?.trim()?.removePrefix("v")?.removePrefix("V") ?: return null
        return if (VERSION_PATTERN.matches(cleaned)) cleaned else null
    }

    /** Returns true when candidate is strictly newer than current (numeric dot-separated segments). */
    fun isNewer(candidateRaw: String?, currentRaw: String?): Boolean {
        val candidate = normalizeVersion(candidateRaw)?.split('.')?.mapNotNull { it.toIntOrNull() } ?: return false
        val current = normalizeVersion(currentRaw)?.split('.')?.mapNotNull { it.toIntOrNull() } ?: return false
        val maxLen = maxOf(candidate.size, current.size)
        for (i in 0 until maxLen) {
            val a = candidate.getOrElse(i) { 0 }
            val b = current.getOrElse(i) { 0 }
            if (a != b) return a > b
        }
        return false
    }

    fun isAllowedReleaseUrl(raw: String?): Boolean {
        if (raw.isNullOrBlank() || raw.contains("..") || raw.contains('\\')) return false
        if (raw.contains("%2e", ignoreCase = true) || raw.contains("%5c", ignoreCase = true)) return false
        return try {
            val uri = URI(raw)
            val path = uri.rawPath ?: return false
            uri.scheme?.lowercase(Locale.ROOT) == "https" &&
                uri.userInfo == null &&
                (uri.port == -1 || uri.port == 443) &&
                uri.host?.lowercase(Locale.ROOT) == "github.com" &&
                RELEASE_PATH_PATTERN.matches(path)
        } catch (_: Exception) {
            false
        }
    }

    fun skipVersion(prefs: SharedPreferences, version: String) {
        val normalized = normalizeVersion(version) ?: return
        prefs.edit().putString(KEY_SKIPPED_VERSION, normalized).apply()
    }

    fun checkIfDue(prefs: SharedPreferences, currentVersion: String?, force: Boolean = false): AvailableUpdate? {
        val current = normalizeVersion(currentVersion) ?: return null
        val now = System.currentTimeMillis()
        if (!force) {
            val lastCheck = prefs.getLong(KEY_LAST_CHECK, 0L)
            if (lastCheck in 1..now && now - lastCheck < CHECK_INTERVAL_MS) return null
        }
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(LATEST_API_URL).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                instanceFollowRedirects = false
                connectTimeout = TIMEOUT_MS
                readTimeout = TIMEOUT_MS
                setRequestProperty("Accept", "application/vnd.github+json")
                setRequestProperty("User-Agent", "KarachanFeed/$current")
            }
            val code = conn.responseCode
            prefs.edit().putLong(KEY_LAST_CHECK, now).apply()
            if (code != HttpURLConnection.HTTP_OK) return null
            val body = conn.inputStream.use { input ->
                val buf = ByteArray(4096)
                val out = java.io.ByteArrayOutputStream()
                var total = 0
                while (true) {
                    val read = input.read(buf)
                    if (read <= 0) break
                    total += read
                    if (total > MAX_RESPONSE_BYTES) return null
                    out.write(buf, 0, read)
                }
                out.toString(Charsets.UTF_8.name())
            }
            val json = JSONObject(body)
            if (json.optBoolean("draft", false) || json.optBoolean("prerelease", false)) return null
            val latest = normalizeVersion(json.optString("tag_name", "")) ?: return null
            if (!isNewer(latest, current)) return null
            if (prefs.getString(KEY_SKIPPED_VERSION, null) == latest) return null
            val htmlUrl = json.optString("html_url", "")
            val safeUrl = if (isAllowedReleaseUrl(htmlUrl)) htmlUrl else "${RELEASES_PREFIX}latest"
            AvailableUpdate(version = latest, releaseUrl = safeUrl)
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }
}
