package org.karafeed

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewHelpersTest {
    @Test
    fun isExternalHttpUrlAcceptsOnlyHttpAndHttpsWithHost() {
        assertTrue(WebViewHelpers.isExternalHttpUrl("https://karachan.org/s/"))
        assertTrue(WebViewHelpers.isExternalHttpUrl("HTTP://example.com/file.zip"))
        assertTrue(WebViewHelpers.isExternalHttpUrl("  https://karachan.org/b/res/1.html  "))

        assertFalse(WebViewHelpers.isExternalHttpUrl(null))
        assertFalse(WebViewHelpers.isExternalHttpUrl(""))
        assertFalse(WebViewHelpers.isExternalHttpUrl("   "))
        assertFalse(WebViewHelpers.isExternalHttpUrl("javascript:alert(1)"))
        assertFalse(WebViewHelpers.isExternalHttpUrl("file:///etc/passwd"))
        assertFalse(WebViewHelpers.isExternalHttpUrl("content://org.karafeed/test"))
        assertFalse(WebViewHelpers.isExternalHttpUrl("intent://scan/#Intent;end"))
        assertFalse(WebViewHelpers.isExternalHttpUrl("data:text/plain;base64,SGk="))
        assertFalse(WebViewHelpers.isExternalHttpUrl("https:///no-host"))
        assertFalse(WebViewHelpers.isExternalHttpUrl("not a url"))
    }

    @Test
    fun resolveBrowserUrlPrefersCurrentThenFallbackThenDefault() {
        assertEquals(
            "https://karachan.org/b/res/123.html",
            WebViewHelpers.resolveBrowserUrl("https://karachan.org/b/res/123.html", "https://karachan.org/s/", "https://karachan.org/s/"),
        )
        assertEquals(
            "https://karachan.org/s/",
            WebViewHelpers.resolveBrowserUrl("about:blank", "https://karachan.org/s/", "https://karachan.org/default"),
        )
        assertEquals(
            "https://karachan.org/default",
            WebViewHelpers.resolveBrowserUrl(null, "javascript:void(0)", "https://karachan.org/default"),
        )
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
