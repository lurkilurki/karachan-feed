package org.karafeed

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.charset.StandardCharsets

class JsBridgeTest {
    private val validToken = "token-01234567-89ab-cdef"

    private class HostFixture(
        token: String = "token-01234567-89ab-cdef",
        var now: Long = 1_000L,
        var dark: Boolean = false,
    ) {
        var haptics = 0
        val toasts = mutableListOf<String>()
        val themes = mutableListOf<String>()
        var updateChecks = 0
        var linkSettingsOpens = 0

        val bridge = HostBridge(
            expectedToken = token,
            nowMs = { now },
            isSystemDarkProvider = { dark },
            onHaptic = { haptics++ },
            onToast = { toasts.add(it) },
            onSetTheme = { themes.add(it) },
            onCheckUpdates = { updateChecks++ },
            onOpenLinkSettings = { linkSettingsOpens++ },
        )
    }

    @Test
    fun tokenValidation_rejectsNullEmptyWrongCaseAndPartialMatches() {
        val expected = validToken.toByteArray(StandardCharsets.UTF_8)
        assertTrue(BridgeGuard.isValidToken(expected, validToken))
        assertFalse(BridgeGuard.isValidToken(expected, null))
        assertFalse(BridgeGuard.isValidToken(expected, ""))
        assertFalse(BridgeGuard.isValidToken(expected, " "))
        assertFalse(BridgeGuard.isValidToken(expected, validToken.uppercase()))
        assertFalse(BridgeGuard.isValidToken(expected, validToken.dropLast(1)))
        assertFalse(BridgeGuard.isValidToken(expected, validToken + "x"))
        assertFalse(BridgeGuard.isValidToken(expected, " $validToken "))
        assertFalse(BridgeGuard.isValidToken(expected, "wrong-token"))
    }

    @Test
    fun originAllowlist_matchesOnlyExactSiteOrigins() {
        assertTrue(DeepLinkPolicy.isAllowedOrigin("https://karachan.org"))
        assertTrue(DeepLinkPolicy.isAllowedOrigin("https://www.karachan.org"))
        assertEquals(2, DeepLinkPolicy.SITE_ORIGINS.size)

        assertFalse(DeepLinkPolicy.isAllowedOrigin(null))
        assertFalse(DeepLinkPolicy.isAllowedOrigin(""))
        assertFalse(DeepLinkPolicy.isAllowedOrigin("http://karachan.org"))
        assertFalse(DeepLinkPolicy.isAllowedOrigin("https://karachan.org/"))
        assertFalse(DeepLinkPolicy.isAllowedOrigin("https://karachan.org:443"))
        assertFalse(DeepLinkPolicy.isAllowedOrigin("https://sub.karachan.org"))
        assertFalse(DeepLinkPolicy.isAllowedOrigin("https://evil.example"))
        assertFalse(DeepLinkPolicy.isAllowedOrigin("HTTPS://KARACHAN.ORG"))
    }

    @Test
    fun hostBridge_rejectsInvalidOrNullTokensAcrossAllMethods() {
        val fx = HostFixture(token = validToken, dark = true)
        for (bad in listOf(null, "", "wrong", "$validToken ")) {
            fx.bridge.haptic(bad)
            fx.bridge.toast(bad, "hello")
            fx.bridge.setTheme(bad, "stars")
            assertFalse(fx.bridge.isSystemDark(bad))
            fx.bridge.checkUpdates(bad)
            fx.bridge.openLinkSettings(bad)
        }
        assertEquals(0, fx.haptics)
        assertTrue(fx.toasts.isEmpty())
        assertTrue(fx.themes.isEmpty())
        assertEquals(0, fx.updateChecks)
        assertEquals(0, fx.linkSettingsOpens)
    }

    @Test
    fun hostBridge_handlesNullableParametersSafely() {
        val fx = HostFixture(token = validToken, dark = true)

        fx.bridge.haptic(null)
        fx.bridge.toast(validToken, null)
        fx.bridge.toast(validToken, "")
        fx.bridge.toast(validToken, "   \t\n\r  ")
        fx.bridge.setTheme(validToken, null)
        assertTrue(fx.bridge.isSystemDark(validToken))

        assertEquals(0, fx.haptics)
        assertTrue(fx.toasts.isEmpty())
        assertEquals(listOf("auto"), fx.themes)

        // Blank/null toast must not consume the rate limit slot.
        fx.bridge.toast(validToken, "ok")
        assertEquals(listOf("ok"), fx.toasts)
    }

    @Test
    fun hostBridge_enforcesPerMethodRateLimitsIndependently() {
        val fx = HostFixture(token = validToken, now = 1_000L)

        // haptic: 50 ms
        fx.bridge.haptic(validToken)
        fx.now = 1_049L
        fx.bridge.haptic(validToken)
        fx.now = 1_050L
        fx.bridge.haptic(validToken)
        assertEquals(2, fx.haptics)

        // toast: 400 ms (independent from haptic)
        fx.now = 1_050L
        fx.bridge.toast(validToken, "first")
        fx.now = 1_449L
        fx.bridge.toast(validToken, "dropped")
        fx.now = 1_450L
        fx.bridge.toast(validToken, "second")
        assertEquals(listOf("first", "second"), fx.toasts)

        // setTheme: 200 ms
        fx.now = 2_000L
        fx.bridge.setTheme(validToken, "stars")
        fx.now = 2_199L
        fx.bridge.setTheme(validToken, "roach")
        fx.now = 2_200L
        fx.bridge.setTheme(validToken, "roach-dark")
        assertEquals(listOf("stars", "roach-dark"), fx.themes)

        // checkUpdates: 1000 ms
        fx.now = 3_000L
        fx.bridge.checkUpdates(validToken)
        fx.now = 3_999L
        fx.bridge.checkUpdates(validToken)
        fx.now = 4_000L
        fx.bridge.checkUpdates(validToken)
        assertEquals(2, fx.updateChecks)

        // openLinkSettings: 1000 ms
        fx.now = 5_000L
        fx.bridge.openLinkSettings(validToken)
        fx.now = 5_999L
        fx.bridge.openLinkSettings(validToken)
        fx.now = 6_000L
        fx.bridge.openLinkSettings(validToken)
        assertEquals(2, fx.linkSettingsOpens)
    }

    @Test
    fun hostBridge_sanitizesToastAndNormalizesTheme() {
        val fx = HostFixture(token = validToken, now = 10_000L)
        fx.bridge.toast(validToken, "  linia 1\r\n\t  linia   2  ")
        fx.now += 500L
        val veryLong = "x".repeat(5_000)
        fx.bridge.toast(validToken, veryLong)

        assertEquals(listOf("linia 1 linia 2", "x".repeat(80)), fx.toasts)

        assertEquals("auto", BridgeGuard.normalizeTheme("auto"))
        assertEquals("roach", BridgeGuard.normalizeTheme("roach"))
        assertEquals("roach-dark", BridgeGuard.normalizeTheme("roach-dark"))
        assertEquals("stars", BridgeGuard.normalizeTheme("stars"))
        assertEquals("auto", BridgeGuard.normalizeTheme(null))
        assertEquals("auto", BridgeGuard.normalizeTheme(""))
        assertEquals("auto", BridgeGuard.normalizeTheme("STARS"))
        assertEquals("auto", BridgeGuard.normalizeTheme("<script>alert(1)</script>"))
    }

    @Test
    fun mediaSaver_rejectsNullAndBadTokenInputsWithoutCrashing() {
        val saver = MediaSaver(resolver = null, initialToken = validToken)

        assertFalse(saver.exists(null, null))
        assertFalse(saver.exists(null, "photo.jpg"))
        assertFalse(saver.exists("", "photo.jpg"))
        assertFalse(saver.exists("wrong", "photo.jpg"))
        assertFalse(saver.exists(validToken, null))

        assertEquals(-1, saver.begin(null, null))
        assertEquals(-1, saver.begin(null, "photo.jpg"))
        assertEquals(-1, saver.begin("wrong", "photo.jpg"))
        assertEquals(-1, saver.begin(validToken, null))

        assertFalse(saver.append(null, 1, null))
        assertFalse(saver.append("wrong", 1, "AAAA"))
        assertFalse(saver.append(validToken, 1, null))
        assertFalse(saver.append(validToken, 999, "not-valid-base64!!!"))
        assertFalse(saver.append(validToken, 999, "A".repeat(MediaSaver.MAX_BASE64_CHUNK_LEN + 1)))

        assertFalse(saver.finish(null, 1, true))
        assertFalse(saver.finish("wrong", 1, true))
        assertFalse(saver.finish(validToken, 999, true))
        assertFalse(saver.finish(validToken, -1, false))
    }

    @Test
    fun mediaSaver_rejectsGarbageUrlsBadMimeEmptyAndOverlongNames() {
        val saver = MediaSaver(resolver = null, initialToken = validToken)
        val garbageNames = listOf(
            "",
            "   ",
            ".",
            "..",
            ".jpg",
            "file.",
            "../secret.jpg",
            "..\\secret.jpg",
            "a..b.jpg",
            "https://evil.example/payload.html",
            "https://karachan.org/b/src/file.svg",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "data:image/svg+xml;base64,PHN2Zz4=",
            "image/svg+xml",
            "text/html",
            "vector.svg",
            "installer.apk",
            "archive.zip",
            "doc.pdf",
            "photo.jpg.exe",
            "a".repeat(20_000),
            "a".repeat(20_000) + ".svg",
        )
        for (bad in garbageNames) {
            assertNull("Expected sanitizeFileName to reject: $bad", MediaSaver.sanitizeFileName(bad))
            assertFalse("Expected exists to reject: $bad", saver.exists(validToken, bad))
            assertEquals("Expected begin to reject: $bad", -1, saver.begin(validToken, bad))
        }

        // Valid extension with very long stem is safely truncated to MAX_BASE_NAME_LEN.
        val longValid = MediaSaver.sanitizeFileName("a".repeat(20_000) + ".PNG")
        assertEquals("a".repeat(MediaSaver.MAX_BASE_NAME_LEN) + ".png" to "png", longValid)

        // URL-like string ending in allowed extension gets sanitized to safe filename characters without slashes/colons.
        val urlLike = MediaSaver.sanitizeFileName("https://karachan.org/b/src/123.jpg")
        assertEquals("https___karachan.org_b_src_123.jpg" to "jpg", urlLike)

        // Stem of only unsafe/trim chars falls back to "media".
        assertEquals("media.jpg" to "jpg", MediaSaver.sanitizeFileName("___---.jpg"))
    }

    @Test
    fun mediaSaver_rejectsGarbageAndCrossKindMagicBytes() {
        val empty = ByteArray(0)
        val html = "<!doctype html><html><script>alert(1)</script></html>".toByteArray()
        val svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>".toByteArray()
        val zipApk = byteArrayOf(0x50, 0x4B, 0x03, 0x04, 0x14, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
        val png = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
        val webm = byteArrayOf(0x1A, 0x45, 0xDF.toByte(), 0xA3.toByte(), 0, 0, 0, 0, 0, 0, 0, 0)

        for (ext in MediaSaver.MIME_ALLOWLIST.keys) {
            assertFalse("Empty bytes must not match $ext", MediaSaver.matchesMagic(ext, empty, 0))
            assertFalse("HTML bytes must not match $ext", MediaSaver.matchesMagic(ext, html, html.size))
            assertFalse("SVG bytes must not match $ext", MediaSaver.matchesMagic(ext, svg, svg.size))
            assertFalse("ZIP/APK bytes must not match $ext", MediaSaver.matchesMagic(ext, zipApk, zipApk.size))
        }

        assertNull(MediaSaver.detectMime("image", html, html.size, "jpg"))
        assertNull(MediaSaver.detectMime("image", svg, svg.size, "png"))
        assertNull(MediaSaver.detectMime("video", zipApk, zipApk.size, "mp4"))
        assertNull(MediaSaver.detectMime("image", empty, 0, "jpg"))
        // Cross-kind smuggling: valid PNG bytes claiming to be video, or valid WebM claiming to be image.
        assertNull(MediaSaver.detectMime("video", png, png.size, "mp4"))
        assertNull(MediaSaver.detectMime("image", webm, webm.size, "jpg"))
        // Unknown kind/extension
        assertNull(MediaSaver.detectMime("text", png, png.size, "svg"))
    }

    @Test
    fun hostBridge_setFeedActiveRequiresValidTokenAndPropagatesTransitions() {
        val states = mutableListOf<Boolean>()
        val bridge = HostBridge(
            expectedToken = "secret-token",
            nowMs = { 1000L },
            isSystemDarkProvider = { false },
            onHaptic = {},
            onToast = {},
            onSetTheme = {},
            onCheckUpdates = {},
            onOpenLinkSettings = {},
            onSetFeedActive = { states.add(it) },
        )

        bridge.setFeedActive(null, false)
        bridge.setFeedActive("", false)
        bridge.setFeedActive("wrong-token", false)
        assertEquals(emptyList<Boolean>(), states)

        // Rapid true -> false transitions (e.g. document_start followed immediately by isChallenge) must not be rate-dropped.
        bridge.setFeedActive("secret-token", true)
        bridge.setFeedActive("secret-token", false)
        bridge.setFeedActive("secret-token", true)
        assertEquals(listOf(true, false, true), states)
    }
}
