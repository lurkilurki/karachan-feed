package org.karafeed

import android.content.SharedPreferences
import android.util.Log
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.util.Locale

data class AvailableUpdate(
    val version: String,
    val releaseUrl: String,
    val apkUrl: String? = null,
    val apkSha256: String? = null,
)

sealed class UpdateCheckResult {
    data class Available(val update: AvailableUpdate) : UpdateCheckResult()
    data class UpToDate(val currentVersion: String) : UpdateCheckResult()
    data class Failed(val reason: String) : UpdateCheckResult()
    object Skipped : UpdateCheckResult()
}

/**
 * Checks the repository's latest GitHub Release in native code (never inside the WebView).
 * Asks api.github.com first, because only it gives the APK's SHA-256, and falls back to the
 * GitHub /releases/latest redirect, which has no unauthenticated rate limit.
 */
object UpdateChecker {
    private const val TAG = "KaraUpdate"
    private const val REPO_PATH = "lurkilurki/karachan-feed"
    private const val LATEST_WEB_URL = "https://github.com/$REPO_PATH/releases/latest"
    private const val LATEST_API_URL = "https://api.github.com/repos/$REPO_PATH/releases/latest"
    private const val RELEASES_PREFIX = "https://github.com/$REPO_PATH/releases/"
    private const val CHECK_INTERVAL_MS = 6L * 60L * 60L * 1000L
    private const val TIMEOUT_MS = 10_000
    private const val MAX_RESPONSE_BYTES = 128 * 1024

    private const val KEY_LAST_CHECK = "update_last_check_ms"
    private const val KEY_SKIPPED_VERSION = "update_skipped_version"
    private const val KEY_REQUIRED_VERSION = "update_required_version"
    private const val KEY_REQUIRED_RELEASE_URL = "update_required_release_url"
    private const val KEY_REQUIRED_APK_URL = "update_required_apk_url"
    private const val KEY_REQUIRED_APK_SHA256 = "update_required_apk_sha256"

    private val VERSION_PATTERN = Regex("^(\\d{1,6}(?:\\.\\d{1,6}){0,3})$")
    private val RELEASE_PATH_PATTERN = Regex("^/$REPO_PATH/releases/(?:latest|tag/[A-Za-z0-9._-]+)$")
    private val RELEASE_TAG_PATH_PATTERN = Regex("^/$REPO_PATH/releases/tag/([A-Za-z0-9._-]+)$")
    private val APK_DOWNLOAD_PATH_PATTERN = Regex("^/$REPO_PATH/releases/download/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+\\.apk$")
    private val SHA256_HEX_PATTERN = Regex("^[0-9a-f]{64}$")
    private val ALLOWED_CDN_HOSTS = setOf("objects.githubusercontent.com", "release-assets.githubusercontent.com")

    fun normalizeVersion(raw: String?): String? {
        val cleaned = raw?.trim()?.removePrefix("v")?.removePrefix("V") ?: return null
        return if (VERSION_PATTERN.matches(cleaned)) cleaned else null
    }

    /** Returns true when candidate is strictly newer than current (numeric dot-separated segments). */
    fun isNewer(candidateRaw: String?, currentRaw: String?): Boolean {
        val candidate = normalizeVersion(candidateRaw)?.split('.')?.map { it.toIntOrNull() ?: return false } ?: return false
        val current = normalizeVersion(currentRaw)?.split('.')?.map { it.toIntOrNull() ?: return false } ?: return false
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

    fun isAllowedApkUrl(raw: String?, allowCdn: Boolean = false): Boolean {
        if (raw.isNullOrBlank() || raw.contains("..") || raw.contains('\\')) return false
        if (raw.contains("%2e", ignoreCase = true) || raw.contains("%5c", ignoreCase = true)) return false
        return try {
            val uri = URI(raw)
            val host = uri.host?.lowercase(Locale.ROOT) ?: return false
            val path = uri.rawPath ?: return false
            if (uri.scheme?.lowercase(Locale.ROOT) != "https" || uri.userInfo != null) return false
            if (uri.port != -1 && uri.port != 443) return false
            if (host == "github.com") return APK_DOWNLOAD_PATH_PATTERN.matches(path)
            allowCdn && host in ALLOWED_CDN_HOSTS
        } catch (_: Exception) {
            false
        }
    }

    internal fun parseSha256Digest(raw: String?): String? {
        val hex = raw?.trim()?.lowercase(Locale.ROOT)?.removePrefix("sha256:") ?: return null
        return if (SHA256_HEX_PATTERN.matches(hex)) hex else null
    }

    internal fun extractTagFromLocation(location: String?): Triple<String, String, String>? {
        val raw = location?.trim() ?: return null
        if (raw.isEmpty() || raw.contains("..") || raw.contains('\\')) return null
        val resolved = try {
            URL(URL(LATEST_WEB_URL), raw).toString()
        } catch (_: Exception) {
            return null
        }
        if (!isAllowedReleaseUrl(resolved)) return null
        val path = try {
            URI(resolved).rawPath ?: return null
        } catch (_: Exception) {
            return null
        }
        val tag = RELEASE_TAG_PATH_PATTERN.matchEntire(path)?.groupValues?.getOrNull(1) ?: return null
        val version = normalizeVersion(tag) ?: return null
        val apkUrl = "${RELEASES_PREFIX}download/$tag/karachan-feed-$version.apk"
        return Triple(version, resolved, apkUrl)
    }

    fun saveRequiredUpdate(prefs: SharedPreferences, update: AvailableUpdate) {
        val version = normalizeVersion(update.version) ?: return
        if (!isAllowedReleaseUrl(update.releaseUrl)) return
        val apkUrl = update.apkUrl?.takeIf { isAllowedApkUrl(it) }
        val existingVersion = normalizeVersion(prefs.getString(KEY_REQUIRED_VERSION, null))
        val existingApkUrl = prefs.getString(KEY_REQUIRED_APK_URL, null)?.takeIf { isAllowedApkUrl(it) }
        val existingSha = if (existingVersion == version && apkUrl != null && existingApkUrl == apkUrl) {
            parseSha256Digest(prefs.getString(KEY_REQUIRED_APK_SHA256, null))
        } else {
            null
        }
        val sha256 = parseSha256Digest(update.apkSha256) ?: existingSha
        prefs.edit()
            .putString(KEY_REQUIRED_VERSION, version)
            .putString(KEY_REQUIRED_RELEASE_URL, update.releaseUrl)
            .putString(KEY_REQUIRED_APK_URL, apkUrl)
            .putString(KEY_REQUIRED_APK_SHA256, sha256)
            .remove(KEY_SKIPPED_VERSION)
            .remove(KEY_LAST_CHECK)
            .apply()
    }

    fun getRequiredUpdate(prefs: SharedPreferences, currentVersion: String?): AvailableUpdate? {
        val current = normalizeVersion(currentVersion) ?: return null
        val version = normalizeVersion(prefs.getString(KEY_REQUIRED_VERSION, null)) ?: return null
        if (!isNewer(version, current)) {
            clearRequiredUpdate(prefs)
            return null
        }
        val releaseUrl = prefs.getString(KEY_REQUIRED_RELEASE_URL, null)
        if (!isAllowedReleaseUrl(releaseUrl)) {
            clearRequiredUpdate(prefs)
            return null
        }
        val apkUrl = prefs.getString(KEY_REQUIRED_APK_URL, null)?.takeIf { isAllowedApkUrl(it) }
        val sha256 = parseSha256Digest(prefs.getString(KEY_REQUIRED_APK_SHA256, null))
        return AvailableUpdate(version = version, releaseUrl = releaseUrl!!, apkUrl = apkUrl, apkSha256 = sha256)
    }

    fun clearRequiredUpdate(prefs: SharedPreferences) {
        prefs.edit()
            .remove(KEY_REQUIRED_VERSION)
            .remove(KEY_REQUIRED_RELEASE_URL)
            .remove(KEY_REQUIRED_APK_URL)
            .remove(KEY_REQUIRED_APK_SHA256)
            .remove(KEY_SKIPPED_VERSION)
            .apply()
    }

    fun check(prefs: SharedPreferences, currentVersion: String?, force: Boolean = false): UpdateCheckResult =
        checkWithFetchers(
            prefs = prefs,
            currentVersion = currentVersion,
            force = force,
            fetchApi = ::checkViaApi,
            fetchRedirect = ::checkViaRedirect,
        )

    internal fun checkWithFetchers(
        prefs: SharedPreferences,
        currentVersion: String?,
        force: Boolean = false,
        nowMs: Long = System.currentTimeMillis(),
        fetchApi: (String) -> UpdateCheckResult,
        fetchRedirect: (String) -> UpdateCheckResult,
        onLogWarning: (String) -> Unit = { Log.w(TAG, it) },
    ): UpdateCheckResult {
        val current = normalizeVersion(currentVersion) ?: return UpdateCheckResult.Failed("nieznana wersja")
        val hasRequired = getRequiredUpdate(prefs, current) != null
        if (!force && !hasRequired) {
            val lastCheck = prefs.getLong(KEY_LAST_CHECK, 0L)
            if (lastCheck in 1..nowMs && nowMs - lastCheck < CHECK_INTERVAL_MS) return UpdateCheckResult.Skipped
        }

        val apiResult = fetchApi(current)
        val outcome = if (apiResult is UpdateCheckResult.Failed) {
            onLogWarning("API check failed (${apiResult.reason}), trying redirect fallback")
            val webResult = fetchRedirect(current)
            if (webResult is UpdateCheckResult.Failed) apiResult else webResult
        } else {
            apiResult
        }

        return when (outcome) {
            is UpdateCheckResult.Available -> {
                saveRequiredUpdate(prefs, outcome.update)
                val persisted = getRequiredUpdate(prefs, current)
                if (persisted != null) UpdateCheckResult.Available(persisted) else outcome
            }
            is UpdateCheckResult.UpToDate -> {
                clearRequiredUpdate(prefs)
                prefs.edit().putLong(KEY_LAST_CHECK, nowMs).apply()
                outcome
            }
            is UpdateCheckResult.Failed -> {
                onLogWarning("update check failed: ${outcome.reason}")
                outcome
            }
            UpdateCheckResult.Skipped -> outcome
        }
    }

    private fun checkViaRedirect(current: String): UpdateCheckResult {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(LATEST_WEB_URL).openConnection() as HttpURLConnection).apply {
                requestMethod = "HEAD"
                instanceFollowRedirects = false
                useCaches = false
                connectTimeout = TIMEOUT_MS
                readTimeout = TIMEOUT_MS
                setRequestProperty("User-Agent", "KarachanFeed/$current")
            }
            val code = conn.responseCode
            if (code in 300..399) {
                val location = conn.getHeaderField("Location")
                val (latest, safeUrl, apkUrl) = extractTagFromLocation(location)
                    ?: return UpdateCheckResult.Failed("nieprawidłowy adres wydania")
                return if (isNewer(latest, current)) {
                    UpdateCheckResult.Available(
                        AvailableUpdate(
                            version = latest,
                            releaseUrl = safeUrl,
                            apkUrl = if (isAllowedApkUrl(apkUrl)) apkUrl else null,
                        ),
                    )
                } else {
                    UpdateCheckResult.UpToDate(current)
                }
            }
            UpdateCheckResult.Failed("HTTP $code")
        } catch (_: Exception) {
            UpdateCheckResult.Failed("brak połączenia")
        } finally {
            conn?.disconnect()
        }
    }

    private fun checkViaApi(current: String): UpdateCheckResult {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(LATEST_API_URL).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                instanceFollowRedirects = false
                useCaches = false
                connectTimeout = TIMEOUT_MS
                readTimeout = TIMEOUT_MS
                setRequestProperty("Accept", "application/vnd.github+json")
                setRequestProperty("User-Agent", "KarachanFeed/$current")
            }
            val code = conn.responseCode
            if (code != HttpURLConnection.HTTP_OK) return UpdateCheckResult.Failed("HTTP $code")
            val body = conn.inputStream.use { input ->
                val buf = ByteArray(4096)
                val out = java.io.ByteArrayOutputStream()
                var total = 0
                while (true) {
                    val read = input.read(buf)
                    if (read <= 0) break
                    total += read
                    if (total > MAX_RESPONSE_BYTES) return UpdateCheckResult.Failed("odpowiedź za duża")
                    out.write(buf, 0, read)
                }
                out.toString(Charsets.UTF_8.name())
            }
            val json = JSONObject(body)
            if (json.optBoolean("draft", false) || json.optBoolean("prerelease", false)) {
                return UpdateCheckResult.UpToDate(current)
            }
            val latest = normalizeVersion(json.optString("tag_name", ""))
                ?: return UpdateCheckResult.Failed("nieprawidłowy tag")
            if (!isNewer(latest, current)) return UpdateCheckResult.UpToDate(current)
            val htmlUrl = json.optString("html_url", "")
            val safeUrl = if (isAllowedReleaseUrl(htmlUrl)) htmlUrl else "${RELEASES_PREFIX}latest"
            var apkUrl: String? = null
            var apkSha256: String? = null
            val assets = json.optJSONArray("assets")
            if (assets != null) {
                val expectedName = "karachan-feed-$latest.apk"
                var fallbackUrl: String? = null
                var fallbackSha: String? = null
                for (i in 0 until assets.length()) {
                    val asset = assets.optJSONObject(i) ?: continue
                    val name = asset.optString("name", "")
                    val downloadUrl = asset.optString("browser_download_url", "")
                    if (name.endsWith(".apk", ignoreCase = true) && isAllowedApkUrl(downloadUrl)) {
                        val sha = parseSha256Digest(asset.optString("digest", ""))
                        if (name.equals(expectedName, ignoreCase = true)) {
                            apkUrl = downloadUrl
                            apkSha256 = sha
                            break
                        }
                        if (fallbackUrl == null) {
                            fallbackUrl = downloadUrl
                            fallbackSha = sha
                        }
                    }
                }
                if (apkUrl == null) {
                    apkUrl = fallbackUrl
                    apkSha256 = fallbackSha
                }
            }
            UpdateCheckResult.Available(
                AvailableUpdate(
                    version = latest,
                    releaseUrl = safeUrl,
                    apkUrl = apkUrl,
                    apkSha256 = apkSha256,
                ),
            )
        } catch (_: Exception) {
            UpdateCheckResult.Failed("brak połączenia")
        } finally {
            conn?.disconnect()
        }
    }
}
