package org.karafeed

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import java.util.Locale

class UpdateInstallerTest {
    @get:Rule
    val tempFolder = TemporaryFolder()

    private val validReleaseUrl = "https://github.com/lurkilurki/karachan-feed/releases/tag/v2.36"
    private val validApkUrl = "https://github.com/lurkilurki/karachan-feed/releases/download/v2.36/karachan-feed-2.36.apk"
    private val validCdnUrl = "https://objects.githubusercontent.com/github-production-release-asset/karachan-feed-2.36.apk"

    private fun fakeApkBytes(extra: String = "payload"): ByteArray =
        byteArrayOf(0x50, 0x4B, 0x03, 0x04) + extra.toByteArray()

    private fun sha256Hex(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256")
            .digest(bytes)
            .joinToString("") { "%02x".format(Locale.ROOT, it) }

    private fun fakeResponse(
        statusCode: Int = 200,
        location: String? = null,
        contentLength: Long? = null,
        body: ByteArray = ByteArray(0),
        streamProvider: (() -> InputStream)? = null,
    ): UpdateInstaller.DownloadResponse = object : UpdateInstaller.DownloadResponse {
        override val statusCode: Int = statusCode
        override val locationHeader: String? = location
        override val contentLength: Long = contentLength ?: body.size.toLong()
        override fun openStream(): InputStream = streamProvider?.invoke() ?: ByteArrayInputStream(body)
        override fun close() = Unit
    }

    @Test
    fun verifyArchiveMetadata_checksAllSecurityInvariants() {
        val certA = setOf("a".repeat(64))
        val certB = setOf("b".repeat(64))
        val installed = UpdateInstaller.PackageMetadata("org.karafeed", "2.35", 46L, certA)
        val validArchive = UpdateInstaller.PackageMetadata("org.karafeed", "2.36", 47L, certA)

        assertNull(
            UpdateInstaller.verifyArchiveMetadata("org.karafeed", installed, validArchive, "2.36", "2.35"),
        )
        assertEquals(
            "nie można odczytać zainstalowanego pakietu",
            UpdateInstaller.verifyArchiveMetadata("org.karafeed", null, validArchive, "2.36", "2.35"),
        )
        assertEquals(
            "niezgodny pakiet APK",
            UpdateInstaller.verifyArchiveMetadata("org.karafeed", installed, null, "2.36", "2.35"),
        )
        assertEquals(
            "niezgodny pakiet APK",
            UpdateInstaller.verifyArchiveMetadata(
                "org.karafeed",
                installed,
                validArchive.copy(packageName = "org.evil.app"),
                "2.36",
                "2.35",
            ),
        )
        assertEquals(
            "pobrana wersja nie jest nowsza",
            UpdateInstaller.verifyArchiveMetadata(
                "org.karafeed",
                installed,
                validArchive.copy(versionName = "2.35"),
                "2.36",
                "2.35",
            ),
        )
        assertEquals(
            "pobrana wersja nie jest nowsza",
            UpdateInstaller.verifyArchiveMetadata(
                "org.karafeed",
                installed,
                validArchive.copy(versionName = "2.35"),
                "2.35",
                "2.35",
            ),
        )
        assertEquals(
            "pobrany kod wersji nie jest nowszy",
            UpdateInstaller.verifyArchiveMetadata(
                "org.karafeed",
                installed,
                validArchive.copy(versionCode = 46L),
                "2.36",
                "2.35",
            ),
        )
        assertEquals(
            "pobrany kod wersji nie jest nowszy",
            UpdateInstaller.verifyArchiveMetadata(
                "org.karafeed",
                installed,
                validArchive.copy(versionCode = 45L),
                "2.36",
                "2.35",
            ),
        )
        assertEquals(
            "niezgodny certyfikat podpisu APK",
            UpdateInstaller.verifyArchiveMetadata(
                "org.karafeed",
                installed,
                validArchive.copy(signingCertSha256s = certB),
                "2.36",
                "2.35",
            ),
        )
        assertEquals(
            "niezgodny certyfikat podpisu APK",
            UpdateInstaller.verifyArchiveMetadata(
                "org.karafeed",
                installed.copy(signingCertSha256s = emptySet()),
                validArchive,
                "2.36",
                "2.35",
            ),
        )
        assertEquals(
            "niezgodny certyfikat podpisu APK",
            UpdateInstaller.verifyArchiveMetadata(
                "org.karafeed",
                installed,
                validArchive.copy(signingCertSha256s = emptySet()),
                "2.36",
                "2.35",
            ),
        )
    }

    @Test
    fun isVerifiedApkFile_validatesSizeMagicDigestAndArchive() {
        val bytes = fakeApkBytes("valid-apk-content")
        val sha = sha256Hex(bytes)
        val file = tempFolder.newFile("valid.apk").apply { writeBytes(bytes) }

        assertTrue(UpdateInstaller.isVerifiedApkFile(file, sha.uppercase(Locale.ROOT), { null }))
        assertFalse(UpdateInstaller.isVerifiedApkFile(file, sha, { "niezgodny certyfikat podpisu APK" }))
        assertFalse(UpdateInstaller.isVerifiedApkFile(file, "0".repeat(64), { null }))
        assertFalse(UpdateInstaller.isVerifiedApkFile(file, sha, { null }, maxBytes = 8L))

        val nonZip = tempFolder.newFile("notzip.apk").apply { writeBytes("HTML_CONTENT".toByteArray()) }
        assertFalse(UpdateInstaller.isVerifiedApkFile(nonZip, sha256Hex(nonZip.readBytes()), { null }))

        val tiny = tempFolder.newFile("tiny.apk").apply { writeBytes(byteArrayOf(0x50, 0x4B, 0x03, 0x04)) }
        assertFalse(UpdateInstaller.isVerifiedApkFile(tiny, sha256Hex(tiny.readBytes()), { null }))

        val missing = File(tempFolder.root, "missing.apk")
        assertFalse(UpdateInstaller.isVerifiedApkFile(missing, sha, { null }))
    }

    @Test
    fun verifyApkBeforeLaunch_rehashesAndDeletesTamperedFile() {
        val bytes = fakeApkBytes("good-apk")
        val sha = sha256Hex(bytes)
        val apk = tempFolder.newFile("cached.apk").apply { writeBytes(bytes) }

        // Valid file passes and remains on disk.
        assertNull(UpdateInstaller.verifyApkBeforeLaunch(apk, "sha256:$sha"))
        assertTrue(apk.exists())

        // Missing or malformed expected digest refuses without deleting file.
        assertEquals("Brak sumy SHA-256 aktualizacji", UpdateInstaller.verifyApkBeforeLaunch(apk, null))
        assertEquals("Brak sumy SHA-256 aktualizacji", UpdateInstaller.verifyApkBeforeLaunch(apk, "not-a-hash"))

        // Tampering with cached file fails pre-launch check and deletes the file.
        apk.writeBytes(fakeApkBytes("tampered-apk"))
        assertEquals("Błędna suma SHA-256 pliku aktualizacji", UpdateInstaller.verifyApkBeforeLaunch(apk, sha))
        assertFalse(apk.exists())

        // Missing file reports unavailable.
        assertEquals("Plik aktualizacji jest niedostępny", UpdateInstaller.verifyApkBeforeLaunch(apk, sha))
    }

    @Test
    fun downloadAndVerify_preValidationAndCachedHit() {
        val dir = tempFolder.newFolder("updates")
        val bytes = fakeApkBytes("cached-release")
        val sha = sha256Hex(bytes)
        val update = AvailableUpdate("2.36", validReleaseUrl, validApkUrl, sha)

        assertEquals(
            UpdateDownloadResult.Failed("nieprawidłowa wersja aktualizacji"),
            UpdateInstaller.downloadAndVerifyCore(
                dir, update.copy(version = "bad-ver"), "2.35", {}, { false },
                { _, _ -> throw AssertionError("no network") }, { _, _, _ -> null },
            ),
        )
        assertEquals(
            UpdateDownloadResult.Failed("brak pliku APK w wydaniu"),
            UpdateInstaller.downloadAndVerifyCore(
                dir, update.copy(apkUrl = null), "2.35", {}, { false },
                { _, _ -> throw AssertionError("no network") }, { _, _, _ -> null },
            ),
        )
        assertEquals(
            UpdateDownloadResult.Failed("niedozwolony adres APK"),
            UpdateInstaller.downloadAndVerifyCore(
                dir, update.copy(apkUrl = "https://evil.example/a.apk"), "2.35", {}, { false },
                { _, _ -> throw AssertionError("no network") }, { _, _, _ -> null },
            ),
        )
        assertEquals(
            UpdateDownloadResult.Failed("brak sumy SHA-256 wydania"),
            UpdateInstaller.downloadAndVerifyCore(
                dir, update.copy(apkSha256 = null), "2.35", {}, { false },
                { _, _ -> throw AssertionError("no network") }, { _, _, _ -> null },
            ),
        )

        // Pre-populate valid cached APK: must return Ready without opening HTTP connection.
        val cached = File(dir, "karachan-feed-2.36.apk").apply { writeBytes(bytes) }
        val progress = mutableListOf<Int>()
        val result = UpdateInstaller.downloadAndVerifyCore(
            dir = dir,
            update = update,
            currentVersion = "2.35",
            onProgress = { progress.add(it) },
            isCancelled = { false },
            openConnection = { _, _ -> throw AssertionError("should not download when cache is valid") },
            verifyArchive = { _, _, _ -> null },
        )
        assertEquals(UpdateDownloadResult.Ready(cached), result)
        assertEquals(listOf(100), progress)
    }

    @Test
    fun downloadAndVerify_happyPathWithCdnRedirectAndProgress() {
        val dir = tempFolder.newFolder("updates-happy")
        val bytes = fakeApkBytes("release-2.36-binary-data")
        val sha = sha256Hex(bytes)
        val update = AvailableUpdate("v2.36", validReleaseUrl, validApkUrl, "sha256:$sha")
        val visited = mutableListOf<String>()
        val progress = mutableListOf<Int>()

        // Put a corrupted cached file to ensure it gets replaced.
        File(dir, "karachan-feed-2.36.apk").writeBytes(fakeApkBytes("stale-bad"))

        val result = UpdateInstaller.downloadAndVerifyCore(
            dir = dir,
            update = update,
            currentVersion = "2.35",
            onProgress = { progress.add(it) },
            isCancelled = { false },
            openConnection = { url, _ ->
                visited.add(url)
                if (url == validApkUrl) {
                    fakeResponse(statusCode = 302, location = validCdnUrl)
                } else {
                    fakeResponse(statusCode = 200, body = bytes)
                }
            },
            verifyArchive = { _, expectedVer, curVer ->
                assertEquals("2.36", expectedVer)
                assertEquals("2.35", curVer)
                null
            },
        )
        assertTrue(result is UpdateDownloadResult.Ready)
        val readyFile = (result as UpdateDownloadResult.Ready).apkFile
        assertEquals("karachan-feed-2.36.apk", readyFile.name)
        assertTrue(readyFile.exists())
        assertEquals(sha, sha256Hex(readyFile.readBytes()))
        assertEquals(listOf(validApkUrl, validCdnUrl), visited)
        assertEquals(100, progress.last())
        assertTrue(dir.listFiles()?.none { it.name.endsWith(".part") } == true)
    }

    @Test
    fun downloadAndVerify_rejectsBadRedirectsHttpErrorsSizesHashesAndArchive() {
        val dir = tempFolder.newFolder("updates-errors")
        val bytes = fakeApkBytes("valid-apk")
        val sha = sha256Hex(bytes)
        val update = AvailableUpdate("2.36", validReleaseUrl, validApkUrl, sha)

        fun runWith(
            openConnection: (String, String) -> UpdateInstaller.DownloadResponse,
            verifyArchive: (File, String, String) -> String? = { _, _, _ -> null },
            isCancelled: () -> Boolean = { false },
            maxApkBytes: Long = UpdateInstaller.MAX_APK_BYTES,
        ): UpdateDownloadResult = UpdateInstaller.downloadAndVerifyCore(
            dir = dir,
            update = update,
            currentVersion = "2.35",
            onProgress = {},
            isCancelled = isCancelled,
            openConnection = openConnection,
            verifyArchive = verifyArchive,
            maxApkBytes = maxApkBytes,
        )

        // Disallowed redirect host
        assertEquals(
            UpdateDownloadResult.Failed("niedozwolone przekierowanie"),
            runWith({ _, _ -> fakeResponse(302, location = "https://evil.example/a.apk") }),
        )
        // Missing Location header
        assertEquals(
            UpdateDownloadResult.Failed("brak adresu przekierowania"),
            runWith({ _, _ -> fakeResponse(302, location = null) }),
        )
        // Too many redirects (>3)
        assertEquals(
            UpdateDownloadResult.Failed("zbyt wiele przekierowań"),
            runWith({ _, _ -> fakeResponse(302, location = validCdnUrl) }),
        )
        // Non-200 HTTP status
        assertEquals(
            UpdateDownloadResult.Failed("HTTP 404"),
            runWith({ _, _ -> fakeResponse(404) }),
        )
        // Content-Length exceeds limit
        assertEquals(
            UpdateDownloadResult.Failed("plik jest zbyt duży"),
            runWith({ _, _ -> fakeResponse(200, contentLength = 100L, body = bytes) }, maxApkBytes = 10L),
        )
        // Stream exceeds limit when Content-Length is unknown (-1)
        assertEquals(
            UpdateDownloadResult.Failed("plik jest zbyt duży"),
            runWith({ _, _ -> fakeResponse(200, contentLength = -1L, body = bytes) }, maxApkBytes = 8L),
        )
        // Empty payload
        assertEquals(
            UpdateDownloadResult.Failed("pusty plik"),
            runWith({ _, _ -> fakeResponse(200, contentLength = 0L, body = ByteArray(0)) }),
        )
        // Truncated payload (written != Content-Length)
        assertEquals(
            UpdateDownloadResult.Failed("niekompletny plik"),
            runWith({ _, _ -> fakeResponse(200, contentLength = bytes.size + 10L, body = bytes) }),
        )
        // Non-ZIP payload
        val html = "<html>not an apk</html>".toByteArray()
        assertEquals(
            UpdateDownloadResult.Failed("uszkodzony plik APK"),
            runWith({ _, _ -> fakeResponse(200, body = html) }),
        )
        // SHA-256 mismatch
        assertEquals(
            UpdateDownloadResult.Failed("błędna suma SHA-256"),
            runWith({ _, _ -> fakeResponse(200, body = fakeApkBytes("other-content")) }),
        )
        // Archive metadata error
        assertEquals(
            UpdateDownloadResult.Failed("niezgodny certyfikat podpisu APK"),
            runWith(
                openConnection = { _, _ -> fakeResponse(200, body = bytes) },
                verifyArchive = { _, _, _ -> "niezgodny certyfikat podpisu APK" },
            ),
        )
        // Cancelled before download
        assertEquals(
            UpdateDownloadResult.Cancelled,
            runWith(
                openConnection = { _, _ -> throw AssertionError("should not connect") },
                isCancelled = { true },
            ),
        )
        // No leftover .part files after all failures
        assertTrue(dir.listFiles()?.none { it.name.endsWith(".part") } == true)
    }
}
