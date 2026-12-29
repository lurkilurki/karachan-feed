package org.karafeed

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID

sealed class UpdateDownloadResult {
    data class Ready(val apkFile: File) : UpdateDownloadResult()
    object Cancelled : UpdateDownloadResult()
    data class Failed(val reason: String) : UpdateDownloadResult()
}

sealed class UpdateInstallResult {
    object Launched : UpdateInstallResult()
    object OpenedSettings : UpdateInstallResult()
    data class Failed(val reason: String) : UpdateInstallResult()
}

/**
 * Downloads verified release APKs straight into cacheDir/updates/ and hands them off
 * to Android's system package installer (which also enforces matching signing certificate).
 */
object UpdateInstaller {
    private const val UPDATES_DIR = "updates"
    private const val MAX_APK_BYTES = 50L * 1024L * 1024L
    private const val MAX_REDIRECTS = 3
    private const val TIMEOUT_MS = 15_000
    private val fileLock = Any()
    private var activeDownloads = 0

    private fun updatesDir(context: Context): File = File(context.cacheDir, UPDATES_DIR)

    fun cleanupOldApks(context: Context) {
        synchronized(fileLock) {
            if (activeDownloads > 0) return
            try {
                updatesDir(context).listFiles()?.forEach { file ->
                    if (file.isFile && (file.name.endsWith(".apk") || file.name.endsWith(".part"))) {
                        file.delete()
                    }
                }
            } catch (_: Exception) {
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun getInstalledPackageInfo(context: Context): PackageInfo? = try {
        val flags = PackageManager.GET_SIGNING_CERTIFICATES
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.packageManager.getPackageInfo(
                context.packageName,
                PackageManager.PackageInfoFlags.of(flags.toLong()),
            )
        } else {
            context.packageManager.getPackageInfo(context.packageName, flags)
        }
    } catch (_: Exception) {
        null
    }

    @Suppress("DEPRECATION")
    private fun getArchivePackageInfo(context: Context, path: String): PackageInfo? = try {
        val flags = PackageManager.GET_SIGNING_CERTIFICATES
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.packageManager.getPackageArchiveInfo(
                path,
                PackageManager.PackageInfoFlags.of(flags.toLong()),
            )
        } else {
            context.packageManager.getPackageArchiveInfo(path, flags)
        }
    } catch (_: Exception) {
        null
    }

    private fun signingCertSha256s(info: PackageInfo): Set<String> {
        val signingInfo = info.signingInfo ?: return emptySet()
        val sigs = if (signingInfo.hasMultipleSigners()) {
            signingInfo.apkContentsSigners
        } else {
            signingInfo.signingCertificateHistory
        }
        if (sigs.isNullOrEmpty()) return emptySet()
        val digest = MessageDigest.getInstance("SHA-256")
        return sigs.map { sig ->
            digest.reset()
            digest.digest(sig.toByteArray()).joinToString("") { "%02x".format(Locale.ROOT, it) }
        }.toSet()
    }

    private fun verifyArchivePackage(
        context: Context,
        file: File,
        expectedVersion: String,
        currentVersion: String,
    ): String? {
        val installed = getInstalledPackageInfo(context) ?: return "nie można odczytać zainstalowanego pakietu"
        val archive = getArchivePackageInfo(context, file.absolutePath) ?: return "niezgodny pakiet APK"
        if (archive.packageName != context.packageName) return "niezgodny pakiet APK"
        val archiveVersion = UpdateChecker.normalizeVersion(archive.versionName)
        if (archiveVersion != expectedVersion || !UpdateChecker.isNewer(archiveVersion, currentVersion)) {
            return "pobrana wersja nie jest nowsza"
        }
        if (archive.longVersionCode <= installed.longVersionCode) {
            return "pobrany kod wersji nie jest nowszy"
        }
        val installedCerts = signingCertSha256s(installed)
        val archiveCerts = signingCertSha256s(archive)
        if (installedCerts.isEmpty() || archiveCerts.isEmpty() || installedCerts != archiveCerts) {
            return "niezgodny certyfikat podpisu APK"
        }
        return null
    }

    private fun isVerifiedApkFile(
        context: Context,
        file: File,
        expectedSha: String,
        expectedVersion: String,
        currentVersion: String,
    ): Boolean {
        if (!file.isFile || file.length() <= 4L || file.length() > MAX_APK_BYTES) return false
        return try {
            val header = ByteArray(4)
            val digest = MessageDigest.getInstance("SHA-256")
            var first = true
            file.inputStream().use { input ->
                val buf = ByteArray(16 * 1024)
                while (true) {
                    val read = input.read(buf)
                    if (read <= 0) break
                    if (first) {
                        if (read < 4) return false
                        System.arraycopy(buf, 0, header, 0, 4)
                        first = false
                    }
                    digest.update(buf, 0, read)
                }
            }
            if (header[0] != 0x50.toByte() || header[1] != 0x4B.toByte() ||
                header[2] != 0x03.toByte() || header[3] != 0x04.toByte()
            ) return false
            val actualSha = digest.digest().joinToString("") { "%02x".format(Locale.ROOT, it) }
            if (!actualSha.equals(expectedSha, ignoreCase = true)) return false
            verifyArchivePackage(context, file, expectedVersion, currentVersion) == null
        } catch (_: Exception) {
            false
        }
    }

    fun downloadAndVerify(
        context: Context,
        update: AvailableUpdate,
        currentVersion: String,
        onProgress: (percent: Int) -> Unit,
        isCancelled: () -> Boolean,
    ): UpdateDownloadResult {
        val safeVersion = UpdateChecker.normalizeVersion(update.version)
            ?: return UpdateDownloadResult.Failed("nieprawidłowa wersja aktualizacji")
        val initialUrl = update.apkUrl ?: return UpdateDownloadResult.Failed("brak pliku APK w wydaniu")
        if (!UpdateChecker.isAllowedApkUrl(initialUrl)) {
            return UpdateDownloadResult.Failed("niedozwolony adres APK")
        }
        val expectedSha = UpdateChecker.parseSha256Digest(update.apkSha256)
            ?: return UpdateDownloadResult.Failed("brak sumy SHA-256 wydania")
        val dir = updatesDir(context)
        val target = File(dir, "karachan-feed-$safeVersion.apk")
        synchronized(fileLock) {
            if (!dir.exists() && !dir.mkdirs()) {
                return UpdateDownloadResult.Failed("nie można utworzyć folderu tymczasowego")
            }
            if (isVerifiedApkFile(context, target, expectedSha, safeVersion, currentVersion)) {
                onProgress(100)
                return UpdateDownloadResult.Ready(target)
            }
            target.delete()
            activeDownloads++
        }

        // Its own file: a download left over from a closed screen can still be running.
        val part = File(dir, "karachan-feed-$safeVersion-${UUID.randomUUID()}.apk.part")
        var conn: HttpURLConnection? = null
        try {
            var currentUrl = initialUrl
            var redirects = 0
            while (true) {
                if (isCancelled()) return UpdateDownloadResult.Cancelled
                conn?.disconnect()
                conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    instanceFollowRedirects = false
                    useCaches = false
                    connectTimeout = TIMEOUT_MS
                    readTimeout = TIMEOUT_MS
                    setRequestProperty("User-Agent", "KarachanFeed/$currentVersion")
                }
                val code = conn.responseCode
                if (code in 300..399) {
                    if (++redirects > MAX_REDIRECTS) return UpdateDownloadResult.Failed("zbyt wiele przekierowań")
                    val location = conn.getHeaderField("Location") ?: return UpdateDownloadResult.Failed("brak adresu przekierowania")
                    val nextUrl = URL(URL(currentUrl), location).toString()
                    if (!UpdateChecker.isAllowedApkUrl(nextUrl, allowCdn = true)) {
                        return UpdateDownloadResult.Failed("niedozwolone przekierowanie")
                    }
                    currentUrl = nextUrl
                    continue
                }
                if (code != HttpURLConnection.HTTP_OK) {
                    return UpdateDownloadResult.Failed("HTTP $code")
                }
                break
            }

            val total = conn!!.contentLengthLong
            if (total > MAX_APK_BYTES) return UpdateDownloadResult.Failed("plik jest zbyt duży")

            val digest = MessageDigest.getInstance("SHA-256")
            val header = ByteArray(4)
            var headerLen = 0
            var written = 0L
            var lastPercent = -1

            conn.inputStream.use { input ->
                FileOutputStream(part).use { output ->
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        if (isCancelled()) {
                            part.delete()
                            return UpdateDownloadResult.Cancelled
                        }
                        val read = input.read(buf)
                        if (read <= 0) break
                        written += read
                        if (written > MAX_APK_BYTES) {
                            part.delete()
                            return UpdateDownloadResult.Failed("plik jest zbyt duży")
                        }
                        if (headerLen < header.size) {
                            val copy = minOf(header.size - headerLen, read)
                            System.arraycopy(buf, 0, header, headerLen, copy)
                            headerLen += copy
                        }
                        digest.update(buf, 0, read)
                        output.write(buf, 0, read)
                        if (total > 0L) {
                            val pct = ((written * 100L) / total).toInt().coerceIn(0, 99)
                            if (pct != lastPercent) {
                                lastPercent = pct
                                onProgress(pct)
                            }
                        }
                    }
                }
            }

            if (written <= 0L) {
                part.delete()
                return UpdateDownloadResult.Failed("pusty plik")
            }
            if (total > 0L && written != total) {
                part.delete()
                return UpdateDownloadResult.Failed("niekompletny plik")
            }
            // APK is a ZIP archive (PK\x03\x04).
            if (headerLen < 4 || header[0] != 0x50.toByte() || header[1] != 0x4B.toByte() ||
                header[2] != 0x03.toByte() || header[3] != 0x04.toByte()
            ) {
                part.delete()
                return UpdateDownloadResult.Failed("uszkodzony plik APK")
            }

            val actualSha = digest.digest().joinToString("") { "%02x".format(Locale.ROOT, it) }
            if (!actualSha.equals(expectedSha, ignoreCase = true)) {
                part.delete()
                return UpdateDownloadResult.Failed("błędna suma SHA-256")
            }

            val archiveError = verifyArchivePackage(context, part, safeVersion, currentVersion)
            if (archiveError != null) {
                part.delete()
                return UpdateDownloadResult.Failed(archiveError)
            }

            val renamed = synchronized(fileLock) {
                target.delete()
                part.renameTo(target)
            }
            if (!renamed) {
                part.delete()
                return UpdateDownloadResult.Failed("nie można zapisać pliku APK")
            }

            onProgress(100)
            return UpdateDownloadResult.Ready(target)
        } catch (_: Exception) {
            part.delete()
            return UpdateDownloadResult.Failed("błąd pobierania")
        } finally {
            conn?.disconnect()
            synchronized(fileLock) {
                activeDownloads = (activeDownloads - 1).coerceAtLeast(0)
            }
        }
    }

    /** Launches the system package installer or opens the unknown-sources permission screen. */
    fun launchInstaller(activity: Activity, apkFile: File): UpdateInstallResult {
        if (!apkFile.isFile || apkFile.length() <= 0L) {
            return UpdateInstallResult.Failed("Plik aktualizacji jest niedostępny")
        }
        if (!activity.packageManager.canRequestPackageInstalls()) {
            val permIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${activity.packageName}"),
            )
            return try {
                activity.startActivity(permIntent)
                UpdateInstallResult.OpenedSettings
            } catch (_: ActivityNotFoundException) {
                UpdateInstallResult.Failed("Brak ekranu uprawnień instalacji w ustawieniach telefonu")
            }
        }
        return try {
            val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.updates", apkFile)
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(installIntent)
            UpdateInstallResult.Launched
        } catch (_: ActivityNotFoundException) {
            UpdateInstallResult.Failed("Brak instalatora pakietów na urządzeniu")
        } catch (_: IllegalArgumentException) {
            UpdateInstallResult.Failed("Nieprawidłowy plik aktualizacji")
        }
    }
}
