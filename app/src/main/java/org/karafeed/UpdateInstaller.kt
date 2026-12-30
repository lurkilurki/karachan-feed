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
import java.io.Closeable
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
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
    internal const val MAX_APK_BYTES = 50L * 1024L * 1024L
    private const val MAX_REDIRECTS = 3
    private const val TIMEOUT_MS = 15_000
    private val fileLock = Any()
    private var activeDownloads = 0

    internal data class PackageMetadata(
        val packageName: String?,
        val versionName: String?,
        val versionCode: Long,
        val signingCertSha256s: Set<String>,
    )

    internal interface DownloadResponse : Closeable {
        val statusCode: Int
        val locationHeader: String?
        val contentLength: Long
        fun openStream(): InputStream
    }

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

    private fun toPackageMetadata(info: PackageInfo): PackageMetadata = PackageMetadata(
        packageName = info.packageName,
        versionName = info.versionName,
        versionCode = info.longVersionCode,
        signingCertSha256s = signingCertSha256s(info),
    )

    internal fun verifyArchiveMetadata(
        expectedPackageName: String,
        installed: PackageMetadata?,
        archive: PackageMetadata?,
        expectedVersion: String,
        currentVersion: String,
    ): String? {
        if (installed == null) return "nie można odczytać zainstalowanego pakietu"
        if (archive == null) return "niezgodny pakiet APK"
        if (archive.packageName != expectedPackageName) return "niezgodny pakiet APK"
        val archiveVersion = UpdateChecker.normalizeVersion(archive.versionName)
        if (archiveVersion != expectedVersion || !UpdateChecker.isNewer(archiveVersion, currentVersion)) {
            return "pobrana wersja nie jest nowsza"
        }
        if (archive.versionCode <= installed.versionCode) {
            return "pobrany kod wersji nie jest nowszy"
        }
        if (installed.signingCertSha256s.isEmpty() ||
            archive.signingCertSha256s.isEmpty() ||
            installed.signingCertSha256s != archive.signingCertSha256s
        ) {
            return "niezgodny certyfikat podpisu APK"
        }
        return null
    }

    private fun verifyArchivePackage(
        context: Context,
        file: File,
        expectedVersion: String,
        currentVersion: String,
    ): String? {
        val installed = getInstalledPackageInfo(context)?.let(::toPackageMetadata)
        val archive = getArchivePackageInfo(context, file.absolutePath)?.let(::toPackageMetadata)
        return verifyArchiveMetadata(
            expectedPackageName = context.packageName,
            installed = installed,
            archive = archive,
            expectedVersion = expectedVersion,
            currentVersion = currentVersion,
        )
    }

    internal fun isZipHeader(header: ByteArray, length: Int = header.size): Boolean =
        length >= 4 &&
            header[0] == 0x50.toByte() &&
            header[1] == 0x4B.toByte() &&
            header[2] == 0x03.toByte() &&
            header[3] == 0x04.toByte()

    internal fun verifyApkFileDigest(
        file: File,
        expectedSha: String,
        maxBytes: Long = MAX_APK_BYTES,
    ): Boolean {
        if (!file.isFile || file.length() <= 4L || file.length() > maxBytes) return false
        return try {
            val header = ByteArray(4)
            var headerLen = 0
            var totalRead = 0L
            val digest = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { input ->
                val buf = ByteArray(16 * 1024)
                while (true) {
                    val read = input.read(buf)
                    if (read <= 0) break
                    totalRead += read
                    if (totalRead > maxBytes) return false
                    if (headerLen < header.size) {
                        val copy = minOf(header.size - headerLen, read)
                        System.arraycopy(buf, 0, header, headerLen, copy)
                        headerLen += copy
                    }
                    digest.update(buf, 0, read)
                }
            }
            if (!isZipHeader(header, headerLen)) return false
            val actualSha = digest.digest().joinToString("") { "%02x".format(Locale.ROOT, it) }
            actualSha.equals(expectedSha, ignoreCase = true)
        } catch (_: Exception) {
            false
        }
    }

    internal fun isVerifiedApkFile(
        file: File,
        expectedSha: String,
        verifyArchive: (File) -> String?,
        maxBytes: Long = MAX_APK_BYTES,
    ): Boolean {
        if (!verifyApkFileDigest(file, expectedSha, maxBytes)) return false
        return verifyArchive(file) == null
    }

    private fun isVerifiedApkFile(
        context: Context,
        file: File,
        expectedSha: String,
        expectedVersion: String,
        currentVersion: String,
    ): Boolean = isVerifiedApkFile(
        file = file,
        expectedSha = expectedSha,
        verifyArchive = { verifyArchivePackage(context, it, expectedVersion, currentVersion) },
    )

    internal fun verifyApkBeforeLaunch(
        apkFile: File,
        expectedSha256: String?,
        maxBytes: Long = MAX_APK_BYTES,
    ): String? {
        if (!apkFile.isFile || apkFile.length() <= 0L) {
            return "Plik aktualizacji jest niedostępny"
        }
        val expectedSha = UpdateChecker.parseSha256Digest(expectedSha256)
            ?: return "Brak sumy SHA-256 aktualizacji"
        if (!verifyApkFileDigest(apkFile, expectedSha, maxBytes)) {
            apkFile.delete()
            return "Błędna suma SHA-256 pliku aktualizacji"
        }
        return null
    }

    private fun openHttpDownloadResponse(url: String, userAgent: String): DownloadResponse {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            instanceFollowRedirects = false
            useCaches = false
            connectTimeout = TIMEOUT_MS
            readTimeout = TIMEOUT_MS
            setRequestProperty("User-Agent", userAgent)
        }
        return object : DownloadResponse {
            override val statusCode: Int get() = conn.responseCode
            override val locationHeader: String? get() = conn.getHeaderField("Location")
            override val contentLength: Long get() = conn.contentLengthLong
            override fun openStream(): InputStream = conn.inputStream
            override fun close() {
                conn.disconnect()
            }
        }
    }

    fun downloadAndVerify(
        context: Context,
        update: AvailableUpdate,
        currentVersion: String,
        onProgress: (percent: Int) -> Unit,
        isCancelled: () -> Boolean,
    ): UpdateDownloadResult = downloadAndVerifyCore(
        dir = updatesDir(context),
        update = update,
        currentVersion = currentVersion,
        onProgress = onProgress,
        isCancelled = isCancelled,
        openConnection = ::openHttpDownloadResponse,
        verifyArchive = { file, expectedVersion, curVersion ->
            verifyArchivePackage(context, file, expectedVersion, curVersion)
        },
    )

    internal fun downloadAndVerifyCore(
        dir: File,
        update: AvailableUpdate,
        currentVersion: String,
        onProgress: (percent: Int) -> Unit,
        isCancelled: () -> Boolean,
        openConnection: (url: String, userAgent: String) -> DownloadResponse,
        verifyArchive: (file: File, expectedVersion: String, currentVersion: String) -> String?,
        maxApkBytes: Long = MAX_APK_BYTES,
    ): UpdateDownloadResult {
        val safeVersion = UpdateChecker.normalizeVersion(update.version)
            ?: return UpdateDownloadResult.Failed("nieprawidłowa wersja aktualizacji")
        val initialUrl = update.apkUrl ?: return UpdateDownloadResult.Failed("brak pliku APK w wydaniu")
        if (!UpdateChecker.isAllowedApkUrl(initialUrl)) {
            return UpdateDownloadResult.Failed("niedozwolony adres APK")
        }
        val expectedSha = UpdateChecker.parseSha256Digest(update.apkSha256)
            ?: return UpdateDownloadResult.Failed("brak sumy SHA-256 wydania")
        val target = File(dir, "karachan-feed-$safeVersion.apk")
        synchronized(fileLock) {
            if (!dir.exists() && !dir.mkdirs()) {
                return UpdateDownloadResult.Failed("nie można utworzyć folderu tymczasowego")
            }
            if (isVerifiedApkFile(target, expectedSha, { verifyArchive(it, safeVersion, currentVersion) }, maxApkBytes)) {
                onProgress(100)
                return UpdateDownloadResult.Ready(target)
            }
            target.delete()
            activeDownloads++
        }

        // Its own file: a download left over from a closed screen can still be running.
        val part = File(dir, "karachan-feed-$safeVersion-${UUID.randomUUID()}.apk.part")
        var response: DownloadResponse? = null
        try {
            var currentUrl = initialUrl
            var redirects = 0
            while (true) {
                if (isCancelled()) return UpdateDownloadResult.Cancelled
                response?.close()
                response = openConnection(currentUrl, "KarachanFeed/$currentVersion")
                val code = response.statusCode
                if (code in 300..399) {
                    if (++redirects > MAX_REDIRECTS) return UpdateDownloadResult.Failed("zbyt wiele przekierowań")
                    val location = response.locationHeader ?: return UpdateDownloadResult.Failed("brak adresu przekierowania")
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

            val total = response!!.contentLength
            if (total > maxApkBytes) return UpdateDownloadResult.Failed("plik jest zbyt duży")

            val digest = MessageDigest.getInstance("SHA-256")
            val header = ByteArray(4)
            var headerLen = 0
            var written = 0L
            var lastPercent = -1

            response.openStream().use { input ->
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
                        if (written > maxApkBytes) {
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
            if (!isZipHeader(header, headerLen)) {
                part.delete()
                return UpdateDownloadResult.Failed("uszkodzony plik APK")
            }

            val actualSha = digest.digest().joinToString("") { "%02x".format(Locale.ROOT, it) }
            if (!actualSha.equals(expectedSha, ignoreCase = true)) {
                part.delete()
                return UpdateDownloadResult.Failed("błędna suma SHA-256")
            }

            val archiveError = verifyArchive(part, safeVersion, currentVersion)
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
            response?.close()
            synchronized(fileLock) {
                activeDownloads = (activeDownloads - 1).coerceAtLeast(0)
            }
        }
    }

    /** Launches the system package installer or opens the unknown-sources permission screen. */
    fun launchInstaller(activity: Activity, apkFile: File, expectedSha256: String?): UpdateInstallResult {
        val precheckError = verifyApkBeforeLaunch(apkFile, expectedSha256)
        if (precheckError != null) {
            return UpdateInstallResult.Failed(precheckError)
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
