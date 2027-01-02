package org.karafeed

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewHelpersTest {
    @Test
    fun normalizeExternalHttpsUrlAcceptsOnlyCleanHttpsAndRebuildsNormalizedUrl() {
        assertEquals(
            "https://karachan.org/s/",
            WebViewHelpers.normalizeExternalHttpsUrl("https://karachan.org/s/"),
        )
        assertEquals(
            "https://karachan.org/b/res/1.html?a=1#p2",
            WebViewHelpers.normalizeExternalHttpsUrl("  HTTPS://Karachan.ORG:443/b/res/1.html?a=1#p2  "),
        )
        assertEquals(
            "https://github.com/lurkilurki/karachan-feed/releases/tag/v2.36",
            WebViewHelpers.normalizeExternalHttpsUrl("https://github.com/lurkilurki/karachan-feed/releases/tag/v2.36"),
        )
        assertEquals(
            "https://karachan.org/b/src/file%20name.jpg",
            WebViewHelpers.normalizeExternalHttpsUrl("https://karachan.org/b/src/file%20name.jpg"),
        )
        assertTrue(WebViewHelpers.isExternalHttpUrl("https://karachan.org/s/"))

        val rejected = listOf(
            null,
            "",
            "   ",
            "http://karachan.org/s/",
            "HTTP://example.com/file.zip",
            "https://karachan.org@evil.example/b/",
            "https://user:pass@karachan.org/b/",
            "https://@karachan.org/b/",
            "https://karachan.org/b/\nfoo",
            "https://karachan.org/b/ foo",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "content://org.karafeed/test",
            "intent://scan/#Intent;end",
            "data:text/plain;base64,SGk=",
            "https:///no-host",
            "not a url",
        )
        for (bad in rejected) {
            assertNull("Expected null for: $bad", WebViewHelpers.normalizeExternalHttpsUrl(bad))
            assertFalse("Expected false for: $bad", WebViewHelpers.isExternalHttpUrl(bad))
        }
    }

    @Test
    fun resolveBrowserUrlRequiresSiteOriginAndFallsBackCleanly() {
        assertEquals(
            "https://karachan.org/b/res/123.html",
            WebViewHelpers.resolveBrowserUrl("  HTTPS://Karachan.org:443/b/res/123.html ", "https://karachan.org/s/", "https://karachan.org/s/"),
        )
        assertEquals(
            "https://www.karachan.org/s/",
            WebViewHelpers.resolveBrowserUrl("https://evil.example/phish", "https://www.karachan.org/s/", "https://karachan.org/s/"),
        )
        assertEquals(
            "https://karachan.org/s/",
            WebViewHelpers.resolveBrowserUrl("http://karachan.org/b/", "https://karachan.org@evil.example/b/", "https://karachan.org/s/"),
        )
        assertEquals(
            "https://karachan.org/s/",
            WebViewHelpers.resolveBrowserUrl(null, "javascript:void(0)", "https://karachan.org/s/"),
        )
    }

    @Test
    fun formatUrlForDisplayTrimsAndTruncatesLongUrls() {
        assertEquals("https://karachan.org/s/", WebViewHelpers.formatUrlForDisplay("  https://karachan.org/s/  "))
        assertEquals("https://ka…", WebViewHelpers.formatUrlForDisplay("https://karachan.org/very/long/path", maxLength = 10))
    }

    @Test
    fun dialogTitleForUrlExtractsHostOrFallsBack() {
        assertEquals("karachan.org", WebViewHelpers.dialogTitleForUrl("https://Karachan.org/b/"))
        assertEquals("Komunikat strony", WebViewHelpers.dialogTitleForUrl("about:blank"))
        assertEquals("Komunikat strony", WebViewHelpers.dialogTitleForUrl(null))
        assertEquals("Komunikat strony", WebViewHelpers.dialogTitleForUrl("javascript:alert(1)"))
    }

    @Test
    fun sanitizeDialogMessageNormalizesAndTruncates() {
        assertEquals("", WebViewHelpers.sanitizeDialogMessage(null))
        assertEquals("", WebViewHelpers.sanitizeDialogMessage("   "))
        assertEquals("a\nb\nc", WebViewHelpers.sanitizeDialogMessage("  a\r\nb\rc  "))
        assertEquals("abcde…", WebViewHelpers.sanitizeDialogMessage("abcdefgh", maxLength = 5))
    }

    @Test
    fun crashThrottleCountsWithinWindowInSameBoot() {
        val r1 = WebViewHelpers.evaluateCrashThrottle("", 5, 5, 10_000L, 60_000L, 3)
        assertFalse(r1.shouldThrottle)
        assertFalse(r1.bootChanged)
        assertEquals("10000", r1.updatedTimestamps)

        val r2 = WebViewHelpers.evaluateCrashThrottle("10000,20000,30000", 5, 5, 40_000L, 60_000L, 3)
        assertTrue(r2.shouldThrottle)
        assertEquals("10000,20000,30000,40000", r2.updatedTimestamps)
    }

    @Test
    fun crashThrottleDiscardsOldBootEntriesAfterReboot() {
        // Before reboot: 3 crashes around 50s uptime. After reboot: 1 crash at 55s uptime.
        val r = WebViewHelpers.evaluateCrashThrottle("45000,48000,50000", 5, 6, 55_000L, 60_000L, 3)
        assertFalse(r.shouldThrottle)
        assertTrue(r.bootChanged)
        assertEquals("55000", r.updatedTimestamps)
    }

    @Test
    fun crashThrottleExpiresEntriesOutsideWindowAndIgnoresGarbage() {
        val r = WebViewHelpers.evaluateCrashThrottle("1000,bad,90000,100000", 5, 5, 110_000L, 60_000L, 3)
        assertFalse(r.shouldThrottle)
        assertEquals("90000,100000,110000", r.updatedTimestamps)
    }

    @Test
    fun crashThrottleHandlesUnavailableBootCount() {
        val r = WebViewHelpers.evaluateCrashThrottle("10000,20000,30000", -1, -1, 40_000L, 60_000L, 3)
        assertTrue(r.shouldThrottle)
        assertFalse(r.bootChanged)
    }
}
