package org.karafeed

import android.content.SharedPreferences
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RendererCrashRecoveryTest {
    private val windowMs = 60_000L
    private val maxRecreates = 3

    @Test
    fun crashThrottle_resetsBothKeysAndUpdatesBootCountAcrossReboots() {
        val prefs = MapPrefs()
        prefs.edit()
            .putInt(WebViewHelpers.PREF_RENDERER_BOOT_COUNT, 10)
            .putString(WebViewHelpers.PREF_RENDERER_CRASHES, "45000,48000,50000")
            .putString(WebViewHelpers.PREF_RENDERER_KILLS, "46000,49000,51000")
            .apply()

        // After reboot (boot 11) at overlapping uptime 55s: must reset crashes AND remove stale kills.
        val throttled = WebViewHelpers.recordRendererTermination(
            prefs = prefs,
            didCrash = true,
            currentBootCount = 11,
            nowElapsedMs = 55_000L,
            windowMs = windowMs,
            maxRecreates = maxRecreates,
        )
        assertFalse(throttled)
        assertEquals(11, prefs.getInt(WebViewHelpers.PREF_RENDERER_BOOT_COUNT, -1))
        assertEquals("55000", prefs.getString(WebViewHelpers.PREF_RENDERER_CRASHES, null))
        assertNull(prefs.getString(WebViewHelpers.PREF_RENDERER_KILLS, null))
    }

    @Test
    fun crashThrottle_firstBootMigrationClearsLegacyTimestampsWithoutBootCount() {
        val prefs = MapPrefs()
        prefs.edit()
            .putString(WebViewHelpers.PREF_RENDERER_CRASHES, "10000,20000,30000")
            .putString(WebViewHelpers.PREF_RENDERER_KILLS, "15000,25000")
            .apply()

        val throttled = WebViewHelpers.recordRendererTermination(
            prefs = prefs,
            didCrash = true,
            currentBootCount = 1,
            nowElapsedMs = 35_000L,
            windowMs = windowMs,
            maxRecreates = maxRecreates,
        )
        assertFalse(throttled)
        assertEquals(1, prefs.getInt(WebViewHelpers.PREF_RENDERER_BOOT_COUNT, -1))
        assertEquals("35000", prefs.getString(WebViewHelpers.PREF_RENDERER_CRASHES, null))
        assertNull(prefs.getString(WebViewHelpers.PREF_RENDERER_KILLS, null))
    }

    @Test
    fun crashThrottle_whenBootCountUnavailable_doesNotResetOrOverwriteBootCount() {
        val prefs = MapPrefs()
        prefs.edit()
            .putInt(WebViewHelpers.PREF_RENDERER_BOOT_COUNT, 7)
            .putString(WebViewHelpers.PREF_RENDERER_CRASHES, "10000,20000,30000")
            .putString(WebViewHelpers.PREF_RENDERER_KILLS, "12000")
            .apply()

        val throttled = WebViewHelpers.recordRendererTermination(
            prefs = prefs,
            didCrash = true,
            currentBootCount = -1,
            nowElapsedMs = 40_000L,
            windowMs = windowMs,
            maxRecreates = maxRecreates,
        )
        assertTrue(throttled)
        assertEquals(7, prefs.getInt(WebViewHelpers.PREF_RENDERER_BOOT_COUNT, -1))
        assertEquals("12000", prefs.getString(WebViewHelpers.PREF_RENDERER_KILLS, null))
    }

    @Test
    fun crashThrottle_tracksCrashesAndKillsIndependentlyWithinSameBoot() {
        val prefs = MapPrefs()
        prefs.edit().putInt(WebViewHelpers.PREF_RENDERER_BOOT_COUNT, 4).apply()

        // 3 crashes + 3 kills within 60s window all auto-recreate.
        for (i in 1..3) {
            assertFalse(
                WebViewHelpers.recordRendererTermination(prefs, didCrash = true, currentBootCount = 4, nowElapsedMs = i * 5_000L, windowMs = windowMs, maxRecreates = maxRecreates),
            )
            assertFalse(
                WebViewHelpers.recordRendererTermination(prefs, didCrash = false, currentBootCount = 4, nowElapsedMs = i * 5_000L + 1_000L, windowMs = windowMs, maxRecreates = maxRecreates),
            )
        }
        // 4th kill throttles kills, while crashes still have 3 entries until a 4th crash occurs.
        assertTrue(
            WebViewHelpers.recordRendererTermination(prefs, didCrash = false, currentBootCount = 4, nowElapsedMs = 20_000L, windowMs = windowMs, maxRecreates = maxRecreates),
        )
        assertTrue(
            WebViewHelpers.recordRendererTermination(prefs, didCrash = true, currentBootCount = 4, nowElapsedMs = 21_000L, windowMs = windowMs, maxRecreates = maxRecreates),
        )
    }

    @Test
    fun crashThrottle_windowBoundariesAndFutureTimestampFiltering() {
        // Exact boundary: 70_000 - 10_000 == 60_000 (inclusive) -> kept.
        val atBoundary = WebViewHelpers.evaluateCrashThrottle(
            savedTimestamps = "10000,20000,30000",
            savedBootCount = 3,
            currentBootCount = 3,
            nowElapsedMs = 70_000L,
            windowMs = windowMs,
            maxRecreates = maxRecreates,
        )
        assertTrue(atBoundary.shouldThrottle)
        assertEquals("10000,20000,30000,70000", atBoundary.updatedTimestamps)

        // Just past boundary: 70_001 - 10_000 == 60_001 -> 10000 expires, so only 3 entries remain.
        val pastBoundary = WebViewHelpers.evaluateCrashThrottle(
            savedTimestamps = "10000,20000,30000",
            savedBootCount = 3,
            currentBootCount = 3,
            nowElapsedMs = 70_001L,
            windowMs = windowMs,
            maxRecreates = maxRecreates,
        )
        assertFalse(pastBoundary.shouldThrottle)
        assertEquals("20000,30000,70001", pastBoundary.updatedTimestamps)

        // Future timestamps (now < saved) are discarded.
        val backwardsClock = WebViewHelpers.evaluateCrashThrottle(
            savedTimestamps = "90000,95000,99000",
            savedBootCount = 3,
            currentBootCount = 3,
            nowElapsedMs = 5_000L,
            windowMs = windowMs,
            maxRecreates = maxRecreates,
        )
        assertFalse(backwardsClock.shouldThrottle)
        assertEquals("5000", backwardsClock.updatedTimestamps)
    }

    @Test
    fun decideRendererRecovery_respectsLifecycleAndDownloadBeforeEvaluatingThrottle() {
        var throttleEvaluated = false

        assertEquals(
            RendererRecoveryAction.IGNORE,
            WebViewHelpers.decideRendererRecovery(
                isFinishingOrDestroyed = true,
                updateDownloadRunning = false,
                evaluateThrottle = { throttleEvaluated = true; true },
            ),
        )
        assertFalse("Throttle must not be evaluated when activity is finishing/destroyed", throttleEvaluated)

        assertEquals(
            RendererRecoveryAction.DEFER_RECREATE_AFTER_DOWNLOAD,
            WebViewHelpers.decideRendererRecovery(
                isFinishingOrDestroyed = false,
                updateDownloadRunning = true,
                evaluateThrottle = { throttleEvaluated = true; true },
            ),
        )
        assertFalse("Throttle must not be evaluated while update download is running", throttleEvaluated)
    }

    @Test
    fun decideRendererRecovery_endToEndRestartThenDialogThenManualReset() {
        val prefs = MapPrefs()
        val boot = 2
        val actions = (1..4).map { idx ->
            WebViewHelpers.decideRendererRecovery(
                isFinishingOrDestroyed = false,
                updateDownloadRunning = false,
                evaluateThrottle = {
                    WebViewHelpers.recordRendererTermination(
                        prefs = prefs,
                        didCrash = true,
                        currentBootCount = boot,
                        nowElapsedMs = idx * 10_000L,
                        windowMs = windowMs,
                        maxRecreates = maxRecreates,
                    )
                },
            )
        }
        assertEquals(
            listOf(
                RendererRecoveryAction.RECREATE_NOW,
                RendererRecoveryAction.RECREATE_NOW,
                RendererRecoveryAction.RECREATE_NOW,
                RendererRecoveryAction.SHOW_CRASH_DIALOG,
            ),
            actions,
        )

        // User taps "Uruchom ponownie" -> clears crash & kill history, keeps boot count.
        WebViewHelpers.clearRendererCrashHistory(prefs)
        assertNull(prefs.getString(WebViewHelpers.PREF_RENDERER_CRASHES, null))
        assertNull(prefs.getString(WebViewHelpers.PREF_RENDERER_KILLS, null))
        assertEquals(boot, prefs.getInt(WebViewHelpers.PREF_RENDERER_BOOT_COUNT, -1))

        val afterReset = WebViewHelpers.decideRendererRecovery(
            isFinishingOrDestroyed = false,
            updateDownloadRunning = false,
            evaluateThrottle = {
                WebViewHelpers.recordRendererTermination(
                    prefs = prefs,
                    didCrash = true,
                    currentBootCount = boot,
                    nowElapsedMs = 45_000L,
                    windowMs = windowMs,
                    maxRecreates = maxRecreates,
                )
            },
        )
        assertEquals(RendererRecoveryAction.RECREATE_NOW, afterReset)
    }

    private class MapPrefs : SharedPreferences {
        private val data = mutableMapOf<String, Any?>()

        override fun getAll(): MutableMap<String, *> = HashMap(data)
        override fun getString(key: String?, defValue: String?): String? = data[key] as? String ?: defValue
        @Suppress("UNCHECKED_CAST")
        override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? =
            data[key] as? MutableSet<String> ?: defValues
        override fun getInt(key: String?, defValue: Int): Int = data[key] as? Int ?: defValue
        override fun getLong(key: String?, defValue: Long): Long = data[key] as? Long ?: defValue
        override fun getFloat(key: String?, defValue: Float): Float = data[key] as? Float ?: defValue
        override fun getBoolean(key: String?, defValue: Boolean): Boolean = data[key] as? Boolean ?: defValue
        override fun contains(key: String?): Boolean = data.containsKey(key)
        override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}
        override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}

        override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
            private val pending = mutableMapOf<String, Any?>()
            private val removed = mutableSetOf<String>()
            private var clearAll = false

            override fun putString(key: String?, value: String?) = apply { if (key != null) pending[key] = value }
            override fun putStringSet(key: String?, values: MutableSet<String>?) = apply { if (key != null) pending[key] = values }
            override fun putInt(key: String?, value: Int) = apply { if (key != null) pending[key] = value }
            override fun putLong(key: String?, value: Long) = apply { if (key != null) pending[key] = value }
            override fun putFloat(key: String?, value: Float) = apply { if (key != null) pending[key] = value }
            override fun putBoolean(key: String?, value: Boolean) = apply { if (key != null) pending[key] = value }
            override fun remove(key: String?) = apply { if (key != null) removed.add(key) }
            override fun clear() = apply { clearAll = true }
            override fun commit(): Boolean { apply(); return true }
            override fun apply() {
                if (clearAll) data.clear()
                removed.forEach { data.remove(it) }
                data.putAll(pending)
            }
        }
    }
}
