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
}
