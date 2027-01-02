package org.karafeed

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DeepLinkPolicyTest {
    @Test
    fun isSite_allowsExactSiteOriginsWithHttpsAndDefaultOr443Port() {
        assertTrue(DeepLinkPolicy.isSite("https://karachan.org/"))
        assertTrue(DeepLinkPolicy.isSite("https://karachan.org/b/res/12345.html#p67890"))
        assertTrue(DeepLinkPolicy.isSite("https://karachan.org/s/?q=test"))
        assertTrue(DeepLinkPolicy.isSite("https://www.karachan.org/b/"))
        assertTrue(DeepLinkPolicy.isSite("https://karachan.org:443/b/"))
        assertTrue(DeepLinkPolicy.isSite("https://www.karachan.org:443/s/"))
    }

    @Test
    fun isSite_isCaseInsensitiveForSchemeAndHost() {
        assertTrue(DeepLinkPolicy.isSite("HTTPS://KARACHAN.ORG/b/"))
        assertTrue(DeepLinkPolicy.isSite("Https://Www.Karachan.Org/s/"))
        assertTrue(DeepLinkPolicy.isSiteParts("HTTPS", "KaRaChAn.OrG", null, -1))
        assertTrue(DeepLinkPolicy.isSiteParts("hTtPs", "WWW.KARACHAN.ORG", null, 443))
    }

    @Test
    fun isSite_rejectsNonHttpsSchemes() {
        assertFalse(DeepLinkPolicy.isSite("http://karachan.org/s/"))
        assertFalse(DeepLinkPolicy.isSite("http://www.karachan.org/b/"))
        assertFalse(DeepLinkPolicy.isSite("HTTP://KARACHAN.ORG/"))
        assertFalse(DeepLinkPolicy.isSite("javascript:alert(1)"))
        assertFalse(DeepLinkPolicy.isSite("file:///karachan.org/s/"))
        assertFalse(DeepLinkPolicy.isSite("content://karachan.org/s/"))
        assertFalse(DeepLinkPolicy.isSite("intent://karachan.org/#Intent;end"))
        assertFalse(DeepLinkPolicy.isSite("mailto:test@karachan.org"))
        assertFalse(DeepLinkPolicy.isSite("data:text/html,<h1>hi</h1>"))
        assertFalse(DeepLinkPolicy.isSite("ftp://karachan.org/s/"))
        assertFalse(DeepLinkPolicy.isSite("about:blank"))
    }

    @Test
    fun isSite_rejectsDisallowedHostsAndSubdomains() {
        assertFalse(DeepLinkPolicy.isSite("https://sub.karachan.org/b/"))
        assertFalse(DeepLinkPolicy.isSite("https://m.karachan.org/b/"))
        assertFalse(DeepLinkPolicy.isSite("https://karachan.org.evil.com/b/"))
        assertFalse(DeepLinkPolicy.isSite("https://evilkarachan.org/b/"))
        assertFalse(DeepLinkPolicy.isSite("https://karachan.com/b/"))
        assertFalse(DeepLinkPolicy.isSite("https://example.com/karachan.org"))
        assertFalse(DeepLinkPolicy.isSite("https://127.0.0.1/b/"))
        assertFalse(DeepLinkPolicy.isSite("https://[::1]/b/"))
        assertFalse(DeepLinkPolicy.isSite("https:///b/"))
        assertFalse(DeepLinkPolicy.isSite("https://karachan.org./b/"))
    }

    @Test
    fun isSite_rejectsNonDefaultPortsAndUserInfo() {
        assertFalse(DeepLinkPolicy.isSite("https://karachan.org:8443/b/"))
        assertFalse(DeepLinkPolicy.isSite("https://karachan.org:80/b/"))
        assertFalse(DeepLinkPolicy.isSite("https://www.karachan.org:444/b/"))
        assertFalse(DeepLinkPolicy.isSiteParts("https", "karachan.org", null, 0))
        assertFalse(DeepLinkPolicy.isSiteParts("https", "karachan.org", null, 8080))

        assertFalse(DeepLinkPolicy.isSite("https://user@karachan.org/b/"))
        assertFalse(DeepLinkPolicy.isSite("https://user:pass@karachan.org/b/"))
        assertFalse(DeepLinkPolicy.isSite("https://karachan.org@evil.com/b/"))
        assertFalse(DeepLinkPolicy.isSite("https://@karachan.org/b/"))
        assertFalse(DeepLinkPolicy.isSiteParts("https", "karachan.org", "", -1))
        assertFalse(DeepLinkPolicy.isSiteParts("https", "karachan.org", "user", 443))
    }

    @Test
    fun isSite_rejectsNullEmptyAndMalformedUrls() {
        assertFalse(DeepLinkPolicy.isSite(null))
        assertFalse(DeepLinkPolicy.isSite(""))
        assertFalse(DeepLinkPolicy.isSite("   "))
        assertFalse(DeepLinkPolicy.isSite("not a url"))
        assertFalse(DeepLinkPolicy.isSite("https://karachan.org/bad path with spaces"))
        assertFalse(DeepLinkPolicy.isSiteParts(null, "karachan.org", null, -1))
        assertFalse(DeepLinkPolicy.isSiteParts("https", null, null, -1))
    }

    @Test
    fun resolveLaunchUrl_acceptsOnlyActionViewWithSiteData() {
        val threadUrl = "https://karachan.org/b/res/999.html"
        assertEquals(threadUrl, DeepLinkPolicy.resolveLaunchUrl(isActionView = true, dataUrl = threadUrl, dataIsSite = true))
        assertEquals(DeepLinkPolicy.START_URL, DeepLinkPolicy.resolveLaunchUrl(isActionView = false, dataUrl = threadUrl, dataIsSite = true))
        assertEquals(DeepLinkPolicy.START_URL, DeepLinkPolicy.resolveLaunchUrl(isActionView = true, dataUrl = null, dataIsSite = false))
        assertEquals(DeepLinkPolicy.START_URL, DeepLinkPolicy.resolveLaunchUrl(isActionView = true, dataUrl = "https://evil.com/", dataIsSite = false))
    }

    @Test
    fun resolveInitialHeldUrl_usesLaunchUrlOnFreshStartAndSavedStateOnRecreate() {
        val launchLink = "https://karachan.org/b/res/1.html"
        val savedLink = "https://karachan.org/b/res/2.html"
        var launchCalled = false

        assertEquals(
            launchLink,
            DeepLinkPolicy.resolveInitialHeldUrl(
                hasSavedInstanceState = false,
                savedHeldUrl = savedLink,
                launchUrl = { launchCalled = true; launchLink },
            ),
        )
        assertTrue(launchCalled)

        launchCalled = false
        assertEquals(
            savedLink,
            DeepLinkPolicy.resolveInitialHeldUrl(
                hasSavedInstanceState = true,
                savedHeldUrl = savedLink,
                launchUrl = { launchCalled = true; launchLink },
            ),
        )
        assertFalse(launchCalled)

        assertEquals(
            DeepLinkPolicy.START_URL,
            DeepLinkPolicy.resolveInitialHeldUrl(
                hasSavedInstanceState = true,
                savedHeldUrl = null,
                launchUrl = { launchLink },
            ),
        )
    }

    @Test
    fun onNewIntent_rejectsInvalidActionOrBlockedLifecycleStates() {
        val url = "https://karachan.org/b/res/42.html"
        assertFalse(
            DeepLinkPolicy.evaluateNewIntent(
                isActionView = false, dataUrl = url, dataIsSite = true,
                webViewUnavailable = false, isFinishingOrDestroyed = false,
                webDestroyed = false, isMandatoryUpdateBlocking = false,
                updateDownloadRunning = false, hasPendingInstall = false, errorDialogShowing = false,
            ).accept,
        )
        assertFalse(
            DeepLinkPolicy.evaluateNewIntent(
                isActionView = true, dataUrl = null, dataIsSite = false,
                webViewUnavailable = false, isFinishingOrDestroyed = false,
                webDestroyed = false, isMandatoryUpdateBlocking = false,
                updateDownloadRunning = false, hasPendingInstall = false, errorDialogShowing = false,
            ).accept,
        )
        assertFalse(
            DeepLinkPolicy.evaluateNewIntent(
                isActionView = true, dataUrl = "https://evil.example/x", dataIsSite = false,
                webViewUnavailable = false, isFinishingOrDestroyed = false,
                webDestroyed = false, isMandatoryUpdateBlocking = false,
                updateDownloadRunning = false, hasPendingInstall = false, errorDialogShowing = false,
            ).accept,
        )
        assertFalse(
            DeepLinkPolicy.evaluateNewIntent(
                isActionView = true, dataUrl = url, dataIsSite = true,
                webViewUnavailable = true, isFinishingOrDestroyed = false,
                webDestroyed = true, isMandatoryUpdateBlocking = false,
                updateDownloadRunning = false, hasPendingInstall = false, errorDialogShowing = false,
            ).accept,
        )
        assertFalse(
            DeepLinkPolicy.evaluateNewIntent(
                isActionView = true, dataUrl = url, dataIsSite = true,
                webViewUnavailable = false, isFinishingOrDestroyed = true,
                webDestroyed = false, isMandatoryUpdateBlocking = false,
                updateDownloadRunning = false, hasPendingInstall = false, errorDialogShowing = false,
            ).accept,
        )
    }

    @Test
    fun heldUrl_whenWebDestroyedWithoutBlockers_recreatesImmediatelyAndOpensAfterSaveRestore() {
        val url = "https://karachan.org/b/res/101.html"
        val intentDecision = DeepLinkPolicy.evaluateNewIntent(
            isActionView = true,
            dataUrl = url,
            dataIsSite = true,
            webViewUnavailable = false,
            isFinishingOrDestroyed = false,
            webDestroyed = true,
            isMandatoryUpdateBlocking = false,
            updateDownloadRunning = false,
            hasPendingInstall = false,
            errorDialogShowing = false,
        )
        assertTrue(intentDecision.accept)
        assertFalse(intentDecision.dismissErrorDialog)
        assertEquals(url, intentDecision.newHeldUrl)
        assertTrue(intentDecision.shouldRecreateNow)
        assertTrue(intentDecision.clearRecreateAfterDownload)
        assertFalse(intentDecision.shouldSyncPageWithUpdate)

        // Simulate onSaveInstanceState -> recreate() -> onCreate -> syncPageWithUpdate()
        val restoredHeldUrl = DeepLinkPolicy.resolveInitialHeldUrl(
            hasSavedInstanceState = true,
            savedHeldUrl = intentDecision.newHeldUrl,
            launchUrl = { DeepLinkPolicy.START_URL },
        )
        assertEquals(url, restoredHeldUrl)

        val syncDecision = DeepLinkPolicy.evaluateSyncPageWithUpdate(
            webDestroyed = false,
            isMandatoryUpdateBlocking = false,
            resumed = true,
            heldUrl = restoredHeldUrl,
        )
        assertFalse(syncDecision.pauseWeb)
        assertTrue(syncDecision.resumeWeb)
        assertEquals(url, syncDecision.urlToLoad)
        assertNull(syncDecision.remainingHeldUrl)
    }

    @Test
    fun heldUrl_whenWebDestroyedAndCrashDialogShowing_waitsForRestartButton() {
        val url = "https://karachan.org/b/res/202.html"
        val intentDecision = DeepLinkPolicy.evaluateNewIntent(
            isActionView = true,
            dataUrl = url,
            dataIsSite = true,
            webViewUnavailable = false,
            isFinishingOrDestroyed = false,
            webDestroyed = true,
            isMandatoryUpdateBlocking = false,
            updateDownloadRunning = false,
            hasPendingInstall = false,
            errorDialogShowing = true,
        )
        assertTrue(intentDecision.accept)
        assertFalse(intentDecision.dismissErrorDialog)
        assertEquals(url, intentDecision.newHeldUrl)
        assertFalse(intentDecision.shouldRecreateNow)
        assertTrue(intentDecision.shouldSyncPageWithUpdate)

        // syncPageWithUpdate while webDestroyed keeps heldUrl intact
        val syncWhileDestroyed = DeepLinkPolicy.evaluateSyncPageWithUpdate(
            webDestroyed = true,
            isMandatoryUpdateBlocking = false,
            resumed = true,
            heldUrl = intentDecision.newHeldUrl,
        )
        assertNull(syncWhileDestroyed.urlToLoad)
        assertEquals(url, syncWhileDestroyed.remainingHeldUrl)

        // User taps "Uruchom ponownie" -> recreate() saves and restores heldUrl
        val restored = DeepLinkPolicy.resolveInitialHeldUrl(
            hasSavedInstanceState = true,
            savedHeldUrl = syncWhileDestroyed.remainingHeldUrl,
            launchUrl = { DeepLinkPolicy.START_URL },
        )
        val syncAfterRestart = DeepLinkPolicy.evaluateSyncPageWithUpdate(
            webDestroyed = false,
            isMandatoryUpdateBlocking = false,
            resumed = true,
            heldUrl = restored,
        )
        assertEquals(url, syncAfterRestart.urlToLoad)
        assertNull(syncAfterRestart.remainingHeldUrl)
    }

    @Test
    fun heldUrl_whenWebDestroyedDuringUpdateDownloadOrPendingInstall_waitsUntilDownloadEnds() {
        val url = "https://karachan.org/b/res/303.html"
        val duringDownload = DeepLinkPolicy.evaluateNewIntent(
            isActionView = true,
            dataUrl = url,
            dataIsSite = true,
            webViewUnavailable = false,
            isFinishingOrDestroyed = false,
            webDestroyed = true,
            isMandatoryUpdateBlocking = true,
            updateDownloadRunning = true,
            hasPendingInstall = false,
            errorDialogShowing = false,
        )
        assertTrue(duringDownload.accept)
        assertFalse(duringDownload.shouldRecreateNow)
        assertEquals(url, duringDownload.newHeldUrl)

        val duringPendingInstall = DeepLinkPolicy.evaluateNewIntent(
            isActionView = true,
            dataUrl = url,
            dataIsSite = true,
            webViewUnavailable = false,
            isFinishingOrDestroyed = false,
            webDestroyed = true,
            isMandatoryUpdateBlocking = true,
            updateDownloadRunning = false,
            hasPendingInstall = true,
            errorDialogShowing = false,
        )
        assertTrue(duringPendingInstall.accept)
        assertFalse(duringPendingInstall.shouldRecreateNow)
        assertEquals(url, duringPendingInstall.newHeldUrl)

        // After download ends and recreate() runs, if mandatory update no longer blocks, heldUrl loads.
        val restored = DeepLinkPolicy.resolveInitialHeldUrl(
            hasSavedInstanceState = true,
            savedHeldUrl = duringDownload.newHeldUrl,
            launchUrl = { DeepLinkPolicy.START_URL },
        )
        val syncBlocked = DeepLinkPolicy.evaluateSyncPageWithUpdate(
            webDestroyed = false,
            isMandatoryUpdateBlocking = true,
            resumed = true,
            heldUrl = restored,
        )
        assertTrue(syncBlocked.pauseWeb)
        assertNull(syncBlocked.urlToLoad)
        assertEquals(url, syncBlocked.remainingHeldUrl)

        val syncUnblocked = DeepLinkPolicy.evaluateSyncPageWithUpdate(
            webDestroyed = false,
            isMandatoryUpdateBlocking = false,
            resumed = true,
            heldUrl = syncBlocked.remainingHeldUrl,
        )
        assertFalse(syncUnblocked.pauseWeb)
        assertEquals(url, syncUnblocked.urlToLoad)
        assertNull(syncUnblocked.remainingHeldUrl)
    }

    @Test
    fun onNewIntent_whenWebAlive_dismissesErrorDialogUnlessMandatoryUpdateBlocks() {
        val url = "https://karachan.org/b/res/404.html"
        val normal = DeepLinkPolicy.evaluateNewIntent(
            isActionView = true,
            dataUrl = url,
            dataIsSite = true,
            webViewUnavailable = false,
            isFinishingOrDestroyed = false,
            webDestroyed = false,
            isMandatoryUpdateBlocking = false,
            updateDownloadRunning = false,
            hasPendingInstall = false,
            errorDialogShowing = true,
        )
        assertTrue(normal.accept)
        assertTrue(normal.dismissErrorDialog)
        assertFalse(normal.shouldRecreateNow)
        assertTrue(normal.shouldSyncPageWithUpdate)

        val blocked = DeepLinkPolicy.evaluateNewIntent(
            isActionView = true,
            dataUrl = url,
            dataIsSite = true,
            webViewUnavailable = false,
            isFinishingOrDestroyed = false,
            webDestroyed = false,
            isMandatoryUpdateBlocking = true,
            updateDownloadRunning = false,
            hasPendingInstall = false,
            errorDialogShowing = true,
        )
        assertTrue(blocked.accept)
        assertFalse(blocked.dismissErrorDialog)
        assertFalse(blocked.shouldRecreateNow)
        assertTrue(blocked.shouldSyncPageWithUpdate)
    }

    @Test
    fun resolveInitialHeldUrl_rejectsNonSiteSavedHeldUrl() {
        val launchLink = "https://karachan.org/b/res/1.html"
        val badSavedUrls = listOf(
            "https://evil.example/b/",
            "http://karachan.org/b/",
            "https://karachan.org@evil.example/b/",
            "https://karachan.org:8443/b/",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "",
        )
        for (bad in badSavedUrls) {
            assertEquals(
                "Expected START_URL for invalid savedHeldUrl: $bad",
                DeepLinkPolicy.START_URL,
                DeepLinkPolicy.resolveInitialHeldUrl(
                    hasSavedInstanceState = true,
                    savedHeldUrl = bad,
                    launchUrl = { launchLink },
                ),
            )
        }
        assertEquals(
            "https://www.karachan.org/b/res/9.html",
            DeepLinkPolicy.resolveInitialHeldUrl(
                hasSavedInstanceState = true,
                savedHeldUrl = "https://www.karachan.org/b/res/9.html",
                launchUrl = { launchLink },
            ),
        )
    }
}
