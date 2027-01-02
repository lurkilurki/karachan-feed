package org.karafeed

import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicLong

internal object BridgeGuard {
    const val HAPTIC_MIN_GAP_MS = 50L
    const val TOAST_MIN_GAP_MS = 400L
    const val SET_THEME_MIN_GAP_MS = 200L
    const val CHECK_UPDATES_MIN_GAP_MS = 1000L
    const val OPEN_LINK_SETTINGS_MIN_GAP_MS = 1000L
    const val MAX_TOAST_LEN = 80

    private val WHITESPACE = Regex("\\s+")

    fun isValidToken(expectedTokenBytes: ByteArray, token: String?): Boolean {
        if (token.isNullOrEmpty()) return false
        return MessageDigest.isEqual(expectedTokenBytes, token.toByteArray(StandardCharsets.UTF_8))
    }

    fun allowRate(last: AtomicLong, nowMs: Long, minGapMs: Long): Boolean {
        while (true) {
            val prev = last.get()
            if (prev != 0L && nowMs - prev < minGapMs) return false
            if (last.compareAndSet(prev, nowMs)) return true
        }
    }

    fun sanitizeToastMessage(message: String?): String? {
        if (message == null) return null
        val clean = message.replace(WHITESPACE, " ").trim().take(MAX_TOAST_LEN)
        return clean.ifEmpty { null }
    }

    fun normalizeTheme(name: String?): String = when (name) {
        "auto", "roach", "roach-dark", "stars" -> name
        else -> "auto"
    }
}

internal class HostBridge(
    expectedToken: String,
    private val nowMs: () -> Long,
    private val isSystemDarkProvider: () -> Boolean,
    private val onHaptic: () -> Unit,
    private val onToast: (String) -> Unit,
    private val onSetTheme: (String) -> Unit,
    private val onCheckUpdates: () -> Unit,
    private val onOpenLinkSettings: () -> Unit,
    private val onSetFeedActive: (Boolean) -> Unit = {},
) {
    private val tokenBytes = expectedToken.toByteArray(StandardCharsets.UTF_8)
    private val lastToast = AtomicLong(0L)
    private val lastHaptic = AtomicLong(0L)
    private val lastSetTheme = AtomicLong(0L)
    private val lastCheckUpdates = AtomicLong(0L)
    private val lastOpenLinkSettings = AtomicLong(0L)

    private fun valid(token: String?): Boolean = BridgeGuard.isValidToken(tokenBytes, token)

    private fun allowRate(last: AtomicLong, minGapMs: Long): Boolean =
        BridgeGuard.allowRate(last, nowMs(), minGapMs)

    fun haptic(token: String?) {
        if (!valid(token) || !allowRate(lastHaptic, BridgeGuard.HAPTIC_MIN_GAP_MS)) return
        onHaptic()
    }

    fun toast(token: String?, message: String?) {
        if (!valid(token)) return
        val clean = BridgeGuard.sanitizeToastMessage(message) ?: return
        if (!allowRate(lastToast, BridgeGuard.TOAST_MIN_GAP_MS)) return
        onToast(clean)
    }

    fun setTheme(token: String?, name: String?) {
        if (!valid(token) || !allowRate(lastSetTheme, BridgeGuard.SET_THEME_MIN_GAP_MS)) return
        onSetTheme(BridgeGuard.normalizeTheme(name))
    }

    fun isSystemDark(token: String?): Boolean = valid(token) && isSystemDarkProvider()

    fun checkUpdates(token: String?) {
        if (!valid(token) || !allowRate(lastCheckUpdates, BridgeGuard.CHECK_UPDATES_MIN_GAP_MS)) return
        onCheckUpdates()
    }

    fun openLinkSettings(token: String?) {
        if (!valid(token) || !allowRate(lastOpenLinkSettings, BridgeGuard.OPEN_LINK_SETTINGS_MIN_GAP_MS)) return
        onOpenLinkSettings()
    }

    fun setFeedActive(token: String?, active: Boolean) {
        if (!valid(token)) return
        onSetFeedActive(active)
    }
}
