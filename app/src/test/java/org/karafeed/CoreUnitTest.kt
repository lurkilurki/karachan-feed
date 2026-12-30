package org.karafeed

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CoreUnitTest {
    @Test
    fun updateChecker_normalizeAndCompareVersions() {
        assertEquals("2.13", UpdateChecker.normalizeVersion("v2.13"))
        assertEquals("2.12.1", UpdateChecker.normalizeVersion(" V2.12.1 "))
        assertNull(UpdateChecker.normalizeVersion("2.12-beta"))
        assertNull(UpdateChecker.normalizeVersion("nightly"))
        assertNull(UpdateChecker.normalizeVersion(""))

        assertTrue(UpdateChecker.isNewer("v2.13", "2.12"))
        assertTrue(UpdateChecker.isNewer("2.12.1", "2.12"))
        assertTrue(UpdateChecker.isNewer("2.10", "2.9"))
        assertFalse(UpdateChecker.isNewer("2.12", "2.12"))
        assertFalse(UpdateChecker.isNewer("2.11", "2.12"))
        assertFalse(UpdateChecker.isNewer("2.13-rc1", "2.12"))
        // Overflow / overly long version segments must be rejected, never silently dropped.
        assertNull(UpdateChecker.normalizeVersion("9999999999.35"))
        assertNull(UpdateChecker.normalizeVersion("1234567.1"))
        assertFalse(UpdateChecker.isNewer("9999999999.35", "2.34"))
        assertEquals("123456.1", UpdateChecker.normalizeVersion("123456.1"))
    }

    @Test
    fun updateChecker_strictReleaseUrlAllowlist() {
        assertTrue(UpdateChecker.isAllowedReleaseUrl("https://github.com/lurkilurki/karachan-feed/releases/latest"))
        assertTrue(UpdateChecker.isAllowedReleaseUrl("https://github.com/lurkilurki/karachan-feed/releases/tag/v2.13"))
        assertFalse(UpdateChecker.isAllowedReleaseUrl("http://github.com/lurkilurki/karachan-feed/releases/latest"))
        assertFalse(UpdateChecker.isAllowedReleaseUrl("https://github.com/lurkilurki/karachan-feed/releases/../issues"))
        assertFalse(UpdateChecker.isAllowedReleaseUrl("https://github.com/lurkilurki/karachan-feed/releases/%2e%2e/issues"))
        assertFalse(UpdateChecker.isAllowedReleaseUrl("https://github.com/other/karachan-feed/releases/latest"))
        assertFalse(UpdateChecker.isAllowedReleaseUrl("https://evil.example/lurkilurki/karachan-feed/releases/latest"))
        assertFalse(UpdateChecker.isAllowedReleaseUrl("https://user@github.com/lurkilurki/karachan-feed/releases/latest"))
        assertFalse(UpdateChecker.isAllowedReleaseUrl("https://github.com:8443/lurkilurki/karachan-feed/releases/latest"))
        assertFalse(UpdateChecker.isAllowedReleaseUrl("https://github.com/lurkilurki/karachan-feed/issues/1"))
    }

    @Test
    fun updateChecker_extractTagFromLocation() {
        assertEquals(
            Triple(
                "2.14",
                "https://github.com/lurkilurki/karachan-feed/releases/tag/v2.14",
                "https://github.com/lurkilurki/karachan-feed/releases/download/v2.14/karachan-feed-2.14.apk",
            ),
            UpdateChecker.extractTagFromLocation("https://github.com/lurkilurki/karachan-feed/releases/tag/v2.14"),
        )
        assertEquals(
            Triple(
                "2.15",
                "https://github.com/lurkilurki/karachan-feed/releases/tag/v2.15",
                "https://github.com/lurkilurki/karachan-feed/releases/download/v2.15/karachan-feed-2.15.apk",
            ),
            UpdateChecker.extractTagFromLocation("/lurkilurki/karachan-feed/releases/tag/v2.15"),
        )
        assertNull(UpdateChecker.extractTagFromLocation("/lurkilurki/karachan-feed/releases/tag/../v2.15"))
        assertNull(UpdateChecker.extractTagFromLocation("https://github.com/lurkilurki/karachan-feed/releases/latest"))
        assertNull(UpdateChecker.extractTagFromLocation("https://evil.example/lurkilurki/karachan-feed/releases/tag/v2.14"))
        assertNull(UpdateChecker.extractTagFromLocation("https://github.com/lurkilurki/karachan-feed/releases/tag/nightly"))
        assertNull(UpdateChecker.extractTagFromLocation(null))
    }

    @Test
    fun updateChecker_apkUrlAndDigestValidation() {
        val validUrl = "https://github.com/lurkilurki/karachan-feed/releases/download/v2.16/karachan-feed-2.16.apk"
        assertTrue(UpdateChecker.isAllowedApkUrl(validUrl))
        assertFalse(UpdateChecker.isAllowedApkUrl("http://github.com/lurkilurki/karachan-feed/releases/download/v2.16/karachan-feed-2.16.apk"))
        assertFalse(UpdateChecker.isAllowedApkUrl("https://github.com/lurkilurki/karachan-feed/releases/download/v2.16/app.zip"))
        assertFalse(UpdateChecker.isAllowedApkUrl("https://github.com/other/karachan-feed/releases/download/v2.16/app.apk"))
        assertFalse(UpdateChecker.isAllowedApkUrl("https://objects.githubusercontent.com/abc/file.apk", allowCdn = false))
        assertTrue(UpdateChecker.isAllowedApkUrl("https://objects.githubusercontent.com/abc/file.apk", allowCdn = true))
        assertTrue(UpdateChecker.isAllowedApkUrl("https://release-assets.githubusercontent.com/abc/file.apk", allowCdn = true))
        assertFalse(UpdateChecker.isAllowedApkUrl("https://evil.example/file.apk", allowCdn = true))

        val hash = "a".repeat(64)
        assertEquals(hash, UpdateChecker.parseSha256Digest("sha256:$hash"))
        assertEquals(hash, UpdateChecker.parseSha256Digest("SHA256:${hash.uppercase()}"))
        assertNull(UpdateChecker.parseSha256Digest("md5:1234"))
        assertNull(UpdateChecker.parseSha256Digest("sha256:short"))
    }

    @Test
    fun updateChecker_requiredUpdateLifecycleAndCleanup() {
        val prefs = InMemoryPrefs()
        val hash = "b".repeat(64)
        val v218 = AvailableUpdate(
            version = "2.18",
            releaseUrl = "https://github.com/lurkilurki/karachan-feed/releases/tag/v2.18",
            apkUrl = "https://github.com/lurkilurki/karachan-feed/releases/download/v2.18/karachan-feed-2.18.apk",
            apkSha256 = hash,
        )
        prefs.edit()
            .putString("update_skipped_version", "2.18")
            .putLong("update_last_check_ms", 123456L)
            .apply()
        UpdateChecker.saveRequiredUpdate(prefs, v218)
        // Legacy skipped-version flag and 6h cooldown are cleared and cannot suppress a required update.
        assertNull(prefs.getString("update_skipped_version", null))
        assertEquals(0L, prefs.getLong("update_last_check_ms", 0L))
        assertEquals(v218, UpdateChecker.getRequiredUpdate(prefs, "2.17"))
        // Redirect fallback without digest preserves the already-known SHA-256 for the same version.
        UpdateChecker.saveRequiredUpdate(prefs, v218.copy(apkSha256 = null))
        assertEquals(hash, UpdateChecker.getRequiredUpdate(prefs, "2.17")?.apkSha256)
        // After updating to 2.18, the persisted requirement is cleared automatically.
        assertNull(UpdateChecker.getRequiredUpdate(prefs, "2.18"))
        assertNull(prefs.getString("update_required_version", null))
        // Tampered URL in prefs is rejected and cleared.
        prefs.edit()
            .putString("update_required_version", "2.19")
            .putString("update_required_release_url", "https://evil.example/update")
            .apply()
        assertNull(UpdateChecker.getRequiredUpdate(prefs, "2.18"))
        assertNull(prefs.getString("update_required_version", null))
    }

    @Test
    fun updateChecker_redirectFallbackPreservesSavedSha256InCheckResult() {
        val prefs = InMemoryPrefs()
        val hash = "c".repeat(64)
        val releaseUrl = "https://github.com/lurkilurki/karachan-feed/releases/tag/v2.36"
        val apkUrl = "https://github.com/lurkilurki/karachan-feed/releases/download/v2.36/karachan-feed-2.36.apk"
        val apiUpdate = AvailableUpdate("2.36", releaseUrl, apkUrl, hash)

        val first = UpdateChecker.checkWithFetchers(
            prefs = prefs,
            currentVersion = "2.35",
            force = true,
            nowMs = 1_000L,
            fetchApi = { UpdateCheckResult.Available(apiUpdate) },
            fetchRedirect = { throw AssertionError("redirect should not run when API succeeds") },
            onLogWarning = {},
        )
        assertEquals(UpdateCheckResult.Available(apiUpdate), first)

        // Next check hits API rate limit; redirect returns same version & asset URL without digest.
        val redirectUpdate = AvailableUpdate("2.36", releaseUrl, apkUrl, apkSha256 = null)
        val second = UpdateChecker.checkWithFetchers(
            prefs = prefs,
            currentVersion = "2.35",
            force = false,
            nowMs = 2_000L,
            fetchApi = { UpdateCheckResult.Failed("HTTP 403") },
            fetchRedirect = { UpdateCheckResult.Available(redirectUpdate) },
            onLogWarning = {},
        )
        assertEquals(UpdateCheckResult.Available(apiUpdate), second)
        assertEquals(hash, UpdateChecker.getRequiredUpdate(prefs, "2.35")?.apkSha256)

        // Redirect for the same version but a different asset URL must NOT reuse the old digest.
        val differentAssetUrl = "https://github.com/lurkilurki/karachan-feed/releases/download/v2.36/karachan-feed-alt.apk"
        val third = UpdateChecker.checkWithFetchers(
            prefs = prefs,
            currentVersion = "2.35",
            force = true,
            nowMs = 3_000L,
            fetchApi = { UpdateCheckResult.Failed("HTTP 403") },
            fetchRedirect = {
                UpdateCheckResult.Available(AvailableUpdate("2.36", releaseUrl, differentAssetUrl, apkSha256 = null))
            },
            onLogWarning = {},
        )
        assertEquals(
            UpdateCheckResult.Available(AvailableUpdate("2.36", releaseUrl, differentAssetUrl, apkSha256 = null)),
            third,
        )
        assertNull(UpdateChecker.getRequiredUpdate(prefs, "2.35")?.apkSha256)

        // Restore digest, then verify a newer version without digest does NOT inherit the old digest.
        UpdateChecker.saveRequiredUpdate(prefs, apiUpdate)
        val v237 = AvailableUpdate(
            version = "2.37",
            releaseUrl = "https://github.com/lurkilurki/karachan-feed/releases/tag/v2.37",
            apkUrl = "https://github.com/lurkilurki/karachan-feed/releases/download/v2.37/karachan-feed-2.37.apk",
            apkSha256 = null,
        )
        val fourth = UpdateChecker.checkWithFetchers(
            prefs = prefs,
            currentVersion = "2.35",
            force = true,
            nowMs = 4_000L,
            fetchApi = { UpdateCheckResult.Failed("HTTP 403") },
            fetchRedirect = { UpdateCheckResult.Available(v237) },
            onLogWarning = {},
        )
        assertEquals(UpdateCheckResult.Available(v237), fourth)
        assertNull(UpdateChecker.getRequiredUpdate(prefs, "2.35")?.apkSha256)
    }

    @Test
    fun updateChecker_checkThrottlingFailureAndUpToDate() {
        val prefs = InMemoryPrefs()
        val now = 10_000_000L
        val upToDate = UpdateChecker.checkWithFetchers(
            prefs = prefs,
            currentVersion = "2.35",
            force = false,
            nowMs = now,
            fetchApi = { UpdateCheckResult.UpToDate("2.35") },
            fetchRedirect = { throw AssertionError("redirect should not run") },
            onLogWarning = {},
        )
        assertEquals(UpdateCheckResult.UpToDate("2.35"), upToDate)

        // Within 6h interval and not forced -> Skipped.
        val skipped = UpdateChecker.checkWithFetchers(
            prefs = prefs,
            currentVersion = "2.35",
            force = false,
            nowMs = now + 60_000L,
            fetchApi = { throw AssertionError("API should not run while throttled") },
            fetchRedirect = { throw AssertionError("redirect should not run while throttled") },
            onLogWarning = {},
        )
        assertEquals(UpdateCheckResult.Skipped, skipped)

        // Both API and redirect fail -> returns API error and does not wipe saved update.
        val hash = "d".repeat(64)
        val saved = AvailableUpdate(
            version = "2.36",
            releaseUrl = "https://github.com/lurkilurki/karachan-feed/releases/tag/v2.36",
            apkUrl = "https://github.com/lurkilurki/karachan-feed/releases/download/v2.36/karachan-feed-2.36.apk",
            apkSha256 = hash,
        )
        UpdateChecker.saveRequiredUpdate(prefs, saved)
        val failed = UpdateChecker.checkWithFetchers(
            prefs = prefs,
            currentVersion = "2.35",
            force = false,
            nowMs = now + 120_000L,
            fetchApi = { UpdateCheckResult.Failed("HTTP 503") },
            fetchRedirect = { UpdateCheckResult.Failed("brak połączenia") },
            onLogWarning = {},
        )
        assertEquals(UpdateCheckResult.Failed("HTTP 503"), failed)
        assertEquals(saved, UpdateChecker.getRequiredUpdate(prefs, "2.35"))

        // Subsequent UpToDate clears the saved required update.
        val cleared = UpdateChecker.checkWithFetchers(
            prefs = prefs,
            currentVersion = "2.35",
            force = true,
            nowMs = now + 180_000L,
            fetchApi = { UpdateCheckResult.UpToDate("2.35") },
            fetchRedirect = { throw AssertionError("redirect should not run") },
            onLogWarning = {},
        )
        assertEquals(UpdateCheckResult.UpToDate("2.35"), cleared)
        assertNull(UpdateChecker.getRequiredUpdate(prefs, "2.35"))
    }

    private class InMemoryPrefs : android.content.SharedPreferences {
        private val data = mutableMapOf<String, Any?>()
        override fun getAll(): MutableMap<String, *> = data.toMutableMap()
        override fun getString(key: String?, defValue: String?): String? = data[key] as? String ?: defValue
        override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? = defValues
        override fun getInt(key: String?, defValue: Int): Int = data[key] as? Int ?: defValue
        override fun getLong(key: String?, defValue: Long): Long = data[key] as? Long ?: defValue
        override fun getFloat(key: String?, defValue: Float): Float = data[key] as? Float ?: defValue
        override fun getBoolean(key: String?, defValue: Boolean): Boolean = data[key] as? Boolean ?: defValue
        override fun contains(key: String?): Boolean = data.containsKey(key)
        override fun edit(): android.content.SharedPreferences.Editor = object : android.content.SharedPreferences.Editor {
            private val pending = mutableMapOf<String, Any?>()
            private var clear = false
            override fun putString(key: String?, value: String?) = apply { if (key != null) pending[key] = value }
            override fun putStringSet(key: String?, values: MutableSet<String>?) = this
            override fun putInt(key: String?, value: Int) = apply { if (key != null) pending[key] = value }
            override fun putLong(key: String?, value: Long) = apply { if (key != null) pending[key] = value }
            override fun putFloat(key: String?, value: Float) = apply { if (key != null) pending[key] = value }
            override fun putBoolean(key: String?, value: Boolean) = apply { if (key != null) pending[key] = value }
            override fun remove(key: String?) = apply { if (key != null) pending[key] = null }
            override fun clear() = apply { clear = true }
            override fun commit(): Boolean { apply(); return true }
            override fun apply() {
                if (clear) data.clear()
                for ((k, v) in pending) if (v == null) data.remove(k) else data[k] = v
            }
        }
        override fun registerOnSharedPreferenceChangeListener(l: android.content.SharedPreferences.OnSharedPreferenceChangeListener?) = Unit
        override fun unregisterOnSharedPreferenceChangeListener(l: android.content.SharedPreferences.OnSharedPreferenceChangeListener?) = Unit
    }

    @Test
    fun mediaSaver_foldersHaveTrailingSlash() {
        assertTrue(MediaSaver.IMAGE_FOLDER.endsWith("/"))
        assertTrue(MediaSaver.VIDEO_FOLDER.endsWith("/"))
    }

    @Test
    fun mediaSaver_sanitizeFileName() {
        assertEquals("cat_pic.jpg" to "jpg", MediaSaver.sanitizeFileName("cat pic.JPG"))
        assertNull(MediaSaver.sanitizeFileName(".hidden.png"))
        assertNull(MediaSaver.sanitizeFileName("a..b.png"))
        assertNull(MediaSaver.sanitizeFileName("vector.svg"))
        assertNull(MediaSaver.sanitizeFileName("UPPER.SVG"))
        assertNull(MediaSaver.sanitizeFileName("../evil.jpg"))
        assertNull(MediaSaver.sanitizeFileName("..\\evil.jpg"))
        assertEquals("dir_pic.png" to "png", MediaSaver.sanitizeFileName("dir/pic.png"))
        assertEquals("media.jpg" to "jpg", MediaSaver.sanitizeFileName("___.jpg"))
        assertNull(MediaSaver.sanitizeFileName("noext"))
        val longName = "a".repeat(120) + ".png"
        val sanitized = MediaSaver.sanitizeFileName(longName)
        assertNotNull(sanitized)
        assertTrue(sanitized!!.first.length <= MediaSaver.MAX_BASE_NAME_LEN + 4)
    }

    @Test
    fun mediaSaver_detectMimeMatchesContent() {
        val png = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0)
        val jpg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte(), 0, 0, 0, 0, 0, 0, 0, 0)
        val avif = byteArrayOf(0, 0, 0, 0x1C, 'f'.code.toByte(), 't'.code.toByte(), 'y'.code.toByte(), 'p'.code.toByte(), 'a'.code.toByte(), 'v'.code.toByte(), 'i'.code.toByte(), 'f'.code.toByte())
        val mp4 = byteArrayOf(0, 0, 0, 0x18, 'f'.code.toByte(), 't'.code.toByte(), 'y'.code.toByte(), 'p'.code.toByte(), 'i'.code.toByte(), 's'.code.toByte(), 'o'.code.toByte(), 'm'.code.toByte())
        val webm = byteArrayOf(0x1A, 0x45, 0xDF.toByte(), 0xA3.toByte(), 0, 0, 0, 0, 0, 0, 0, 0)
        val html = "<html><body>".toByteArray()

        assertEquals("image/png", MediaSaver.detectMime("image", png, png.size))
        assertEquals("image/jpeg", MediaSaver.detectMime("image", jpg, jpg.size))
        assertEquals("image/avif", MediaSaver.detectMime("image", avif, avif.size))
        assertNull(MediaSaver.detectMime("video", avif, avif.size))
        assertEquals("video/mp4", MediaSaver.detectMime("video", mp4, mp4.size))
        assertEquals("video/mp4", MediaSaver.detectMime("video", mp4, mp4.size, "mp4"))
        assertEquals("video/quicktime", MediaSaver.detectMime("video", mp4, mp4.size, "mov"))
        assertEquals("image/png", MediaSaver.detectMime("image", png, png.size, "jpg"))
        assertEquals("video/webm", MediaSaver.detectMime("video", webm, webm.size))
        assertNull(MediaSaver.detectMime("image", webm, webm.size))
        assertNull(MediaSaver.detectMime("image", html, html.size))

        // Stricter BMP & MP4/MOV magic-byte checks + GIF/WebP/OGV coverage.
        val validBmp = byteArrayOf(
            'B'.code.toByte(), 'M'.code.toByte(), 0x36, 0, 0, 0,
            0, 0, 0, 0, 0x36, 0, 0, 0,
            40, 0, 0, 0,
        )
        val shortBmp = byteArrayOf('B'.code.toByte(), 'M'.code.toByte())
        val badReservedBmp = validBmp.copyOf().apply { this[6] = 1 }
        val badDibBmp = validBmp.copyOf().apply { this[14] = 99 }
        assertEquals("image/bmp", MediaSaver.detectMime("image", validBmp, validBmp.size, "bmp"))
        assertNull(MediaSaver.detectMime("image", shortBmp, shortBmp.size, "bmp"))
        assertNull(MediaSaver.detectMime("image", badReservedBmp, badReservedBmp.size, "bmp"))
        assertNull(MediaSaver.detectMime("image", badDibBmp, badDibBmp.size, "bmp"))

        val badBoxMp4 = byteArrayOf(0, 0, 0, 4, 'f'.code.toByte(), 't'.code.toByte(), 'y'.code.toByte(), 'p'.code.toByte(), 'i'.code.toByte(), 's'.code.toByte(), 'o'.code.toByte(), 'm'.code.toByte())
        val badBrandMp4 = byteArrayOf(0, 0, 0, 0x18, 'f'.code.toByte(), 't'.code.toByte(), 'y'.code.toByte(), 'p'.code.toByte(), 'e'.code.toByte(), 'v'.code.toByte(), 'i'.code.toByte(), 'l'.code.toByte())
        val qtMov = byteArrayOf(0, 0, 0, 0x14, 'f'.code.toByte(), 't'.code.toByte(), 'y'.code.toByte(), 'p'.code.toByte(), 'q'.code.toByte(), 't'.code.toByte(), ' '.code.toByte(), ' '.code.toByte())
        assertNull(MediaSaver.detectMime("video", badBoxMp4, badBoxMp4.size, "mp4"))
        assertNull(MediaSaver.detectMime("video", badBrandMp4, badBrandMp4.size, "mp4"))
        assertEquals("video/quicktime", MediaSaver.detectMime("video", qtMov, qtMov.size, "mov"))

        val gif = byteArrayOf('G'.code.toByte(), 'I'.code.toByte(), 'F'.code.toByte(), '8'.code.toByte(), '9'.code.toByte(), 'a'.code.toByte(), 1, 0, 1, 0, 0, 0)
        val webp = byteArrayOf('R'.code.toByte(), 'I'.code.toByte(), 'F'.code.toByte(), 'F'.code.toByte(), 0x10, 0, 0, 0, 'W'.code.toByte(), 'E'.code.toByte(), 'B'.code.toByte(), 'P'.code.toByte())
        val ogv = byteArrayOf('O'.code.toByte(), 'g'.code.toByte(), 'g'.code.toByte(), 'S'.code.toByte(), 0, 2, 0, 0, 0, 0, 0, 0)
        assertEquals("image/gif", MediaSaver.detectMime("image", gif, gif.size, "gif"))
        assertEquals("image/webp", MediaSaver.detectMime("image", webp, webp.size, "webp"))
        assertEquals("video/ogg", MediaSaver.detectMime("video", ogv, ogv.size, "ogv"))
    }
}
