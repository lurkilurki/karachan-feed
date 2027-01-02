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
    fun dialogTitleForUrlPrefixesHostOrFallsBack() {
        assertEquals("Komunikat strony: karachan.org", WebViewHelpers.dialogTitleForUrl("https://Karachan.org/b/"))
        assertEquals("Komunikat strony", WebViewHelpers.dialogTitleForUrl("https://karachan.org@evil.example/b/"))
        assertEquals("Komunikat strony", WebViewHelpers.dialogTitleForUrl("about:blank"))
        assertEquals("Komunikat strony", WebViewHelpers.dialogTitleForUrl(null))
        assertEquals("Komunikat strony", WebViewHelpers.dialogTitleForUrl("javascript:alert(1)"))
    }

    @Test
    fun downloadPromptGateIgnoresFeedModeAndForeignUrls() {
        val gate = DownloadPromptGate(cooldownMs = 3_000L)
        // Feed mode always ignores downloads
        assertNull(gate.evaluate(feedActive = true, url = "https://karachan.org/b/src/1.jpg", dialogShowing = false, nowMs = 1_000L))
        // Foreign host, http, userInfo, non-https rejected in plain-site mode
        assertNull(gate.evaluate(feedActive = false, url = "https://evil.example/app.apk", dialogShowing = false, nowMs = 1_000L))
        assertNull(gate.evaluate(feedActive = false, url = "http://karachan.org/b/src/1.jpg", dialogShowing = false, nowMs = 1_000L))
        assertNull(gate.evaluate(feedActive = false, url = "https://karachan.org@evil.example/a.apk", dialogShowing = false, nowMs = 1_000L))
        // Valid site URL in plain-site mode succeeds and returns normalized URL
        assertEquals(
            "https://karachan.org/b/src/1.jpg",
            gate.evaluate(feedActive = false, url = "  HTTPS://Karachan.org:443/b/src/1.jpg ", dialogShowing = false, nowMs = 1_000L),
        )
    }

    @Test
    fun downloadPromptGateEnforcesSingleDialogAndCooldown() {
        val gate = DownloadPromptGate(cooldownMs = 3_000L)
        // Blocked when another dialog is already showing (does not start cooldown)
        assertNull(gate.evaluate(feedActive = false, url = "https://karachan.org/b/src/1.jpg", dialogShowing = true, nowMs = 1_000L))
        // First prompt allowed
        assertEquals(
            "https://karachan.org/b/src/1.jpg",
            gate.evaluate(feedActive = false, url = "https://karachan.org/b/src/1.jpg", dialogShowing = false, nowMs = 1_000L),
        )
        // Blocked during cooldown
        assertNull(gate.evaluate(feedActive = false, url = "https://karachan.org/b/src/2.jpg", dialogShowing = false, nowMs = 2_500L))
        assertNull(gate.evaluate(feedActive = false, url = "https://karachan.org/b/src/2.jpg", dialogShowing = false, nowMs = 3_999L))
        // Allowed once cooldown elapses
        assertEquals(
            "https://karachan.org/b/src/2.jpg",
            gate.evaluate(feedActive = false, url = "https://karachan.org/b/src/2.jpg", dialogShowing = false, nowMs = 4_000L),
        )
    }

    @Test
    fun jsDialogPolicySuppressesInFeedModeAndForeignOrigins() {
        val policy = JsDialogPolicy()
        assertEquals(
            JsDialogDecision.SUPPRESS,
            policy.evaluate(feedActive = true, url = "https://karachan.org/b/", dialogShowing = false, nowMs = 1_000L),
        )
        assertEquals(
            JsDialogDecision.SUPPRESS,
            policy.evaluate(feedActive = false, url = "https://evil.example/", dialogShowing = false, nowMs = 1_000L),
        )
        assertEquals(
            JsDialogDecision.SUPPRESS,
            policy.evaluate(feedActive = false, url = "http://karachan.org/b/", dialogShowing = false, nowMs = 1_000L),
        )
        assertEquals(
            JsDialogDecision.SUPPRESS,
            policy.evaluate(feedActive = false, url = "https://karachan.org/b/", dialogShowing = true, nowMs = 1_000L),
        )
    }

    @Test
    fun jsDialogPolicyRateLimitsOffersSuppressOptionAndRemembersSessionMute() {
        val policy = JsDialogPolicy(windowMs = 10_000L, maxDialogsPerWindow = 5, suppressOptionAt = 3)
        val site = "https://karachan.org/b/"

        assertEquals(JsDialogDecision.SHOW, policy.evaluate(false, site, false, 1_000L))
        assertEquals(JsDialogDecision.SHOW, policy.evaluate(false, site, false, 1_100L))
        assertEquals(JsDialogDecision.SHOW_WITH_SUPPRESS_OPTION, policy.evaluate(false, site, false, 1_200L))
        assertEquals(JsDialogDecision.SHOW_WITH_SUPPRESS_OPTION, policy.evaluate(false, site, false, 1_300L))
        assertEquals(JsDialogDecision.SHOW_WITH_SUPPRESS_OPTION, policy.evaluate(false, site, false, 1_400L))
        // 6th dialog within 10s window is rate-limited
        assertEquals(JsDialogDecision.SUPPRESS, policy.evaluate(false, site, false, 1_500L))
        // After window expires, dialogs can show again (still offering suppress option)
        assertEquals(JsDialogDecision.SHOW_WITH_SUPPRESS_OPTION, policy.evaluate(false, site, false, 12_000L))

        // Session-wide suppression permanently mutes further dialogs
        assertFalse(policy.isSuppressedForSession())
        policy.suppressForSession()
        assertTrue(policy.isSuppressedForSession())
        assertEquals(JsDialogDecision.SUPPRESS, policy.evaluate(false, site, false, 30_000L))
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

    @Test
    fun initializeWebViewChecksPackageThenCreatesThenQueriesFeatureInOrder() {
        val steps = mutableListOf<String>()
        val result = WebViewHelpers.initializeWebView(
            hasEnabledPackage = {
                steps += "package"
                true
            },
            createWebView = {
                steps += "create"
                "fake-webview"
            },
            destroyWebView = { steps += "destroy:$it" },
            supportsDocumentStartScript = {
                steps += "feature"
                true
            },
        )
        assertEquals(WebViewInitResult.Ready("fake-webview", atDocumentStart = true), result)
        assertEquals(listOf("package", "create", "feature"), steps)
    }

    @Test
    fun initializeWebViewStopsBeforeWebViewAndWebkitWhenPackageMissing() {
        val steps = mutableListOf<String>()
        val result = WebViewHelpers.initializeWebView(
            hasEnabledPackage = {
                steps += "package"
                false
            },
            createWebView = {
                steps += "create"
                "fake-webview"
            },
            destroyWebView = { steps += "destroy" },
            supportsDocumentStartScript = {
                steps += "feature"
                true
            },
        )
        assertEquals(WebViewInitResult.Unavailable, result)
        assertEquals(listOf("package"), steps)
    }

    @Test
    fun initializeWebViewStopsBeforeWebkitWhenCreateWebViewFails() {
        val steps = mutableListOf<String>()
        val result = WebViewHelpers.initializeWebView(
            hasEnabledPackage = {
                steps += "package"
                true
            },
            createWebView = {
                steps += "create"
                throw RuntimeException("MissingWebViewPackageException: not enabled for current user")
            },
            destroyWebView = { steps += "destroy" },
            supportsDocumentStartScript = {
                steps += "feature"
                true
            },
        )
        assertEquals(WebViewInitResult.Unavailable, result)
        assertEquals(listOf("package", "create"), steps)
    }

    @Test
    fun initializeWebViewCatchesLinkageErrorsAndDestroysCreatedWebView() {
        val errors: List<Throwable> = listOf(
            ExceptionInInitializerError(RuntimeException("MissingWebViewPackageException")),
            NoClassDefFoundError("androidx.webkit.internal.WebViewGlueCommunicator"),
            UnsatisfiedLinkError("libwebviewchromium.so"),
        )
        for (err in errors) {
            var destroyed: String? = null
            val result = WebViewHelpers.initializeWebView(
                hasEnabledPackage = { true },
                createWebView = { "created" },
                destroyWebView = { destroyed = it },
                supportsDocumentStartScript = { throw err },
            )
            assertEquals(WebViewInitResult.Unavailable, result)
            assertEquals("created", destroyed)
        }
    }

    @Test
    fun initializeWebViewCatchesPackageProbeException() {
        val result = WebViewHelpers.initializeWebView(
            hasEnabledPackage = { throw SecurityException("denied") },
            createWebView = { "unused" },
            destroyWebView = { },
            supportsDocumentStartScript = { true },
        )
        assertEquals(WebViewInitResult.Unavailable, result)
    }

    @Test
    fun initializeWebViewRethrowsFatalVmErrors() {
        val fatals: List<Throwable> = listOf(
            OutOfMemoryError("oom"),
            StackOverflowError("stack"),
            InternalError("vm"),
            ThreadDeath(),
        )
        for (fatal in fatals) {
            assertTrue(WebViewHelpers.isFatalError(fatal))
            var caught: Throwable? = null
            try {
                WebViewHelpers.initializeWebView(
                    hasEnabledPackage = { true },
                    createWebView = { "created" },
                    destroyWebView = { },
                    supportsDocumentStartScript = { throw fatal },
                )
            } catch (t: Throwable) {
                caught = t
            }
            assertEquals(fatal, caught)
        }
        assertFalse(WebViewHelpers.isFatalError(ExceptionInInitializerError()))
        assertFalse(WebViewHelpers.isFatalError(NoClassDefFoundError()))
        assertFalse(WebViewHelpers.isFatalError(UnsatisfiedLinkError()))
        assertFalse(WebViewHelpers.isFatalError(RuntimeException()))
    }
}
