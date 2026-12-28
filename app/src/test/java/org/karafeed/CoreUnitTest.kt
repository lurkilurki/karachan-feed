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
        assertEquals("video/webm", MediaSaver.detectMime("video", webm, webm.size))
        assertNull(MediaSaver.detectMime("image", webm, webm.size))
        assertNull(MediaSaver.detectMime("image", html, html.size))
    }
}
