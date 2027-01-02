package org.karafeed

import android.content.ContentResolver
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.SystemClock
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import java.io.IOException
import java.io.OutputStream
import java.nio.charset.StandardCharsets
import java.util.Locale
import java.util.concurrent.atomic.AtomicInteger

/**
 * Writes files downloaded by feed.js to the gallery under KaraFeed albums.
 * Hardened against same-origin script abuse: strict extension/MIME allowlist (no SVG),
 * magic-byte sniffing, filename sanitization, per-file size cap, concurrency cap,
 * constant-time token validation, and synchronized lifecycle cleanup.
 */
class MediaSaver internal constructor(
    private val resolver: ContentResolver?,
    initialToken: String,
) {
    constructor(context: Context, initialToken: String) : this(context.applicationContext.contentResolver, initialToken)
    private class Item(val uri: Uri, val out: OutputStream, val kind: String, val ext: String) {
        var bytesWritten: Long = 0L
        val header = ByteArray(18)
        var headerLen: Int = 0
        var headerChecked: Boolean = false
        var closed: Boolean = false
        var rejected: Boolean = false // once refused, nothing more is written and the file is deleted
        var detectedMime: String? = null
        var lastActivityMs: Long = SystemClock.elapsedRealtime()
    }

    internal companion object {
        const val MAX_FILE_BYTES = 150L * 1024L * 1024L
        const val MAX_CONCURRENT = 10
        const val ORPHAN_AGE_SECONDS = 60L * 60L
        const val SESSION_TTL_MS = 60_000L
        const val MAX_BASE64_CHUNK_LEN = 262_144
        const val MAX_BASE_NAME_LEN = 80
        const val IMAGE_FOLDER = "Pictures/KaraFeed/"
        const val VIDEO_FOLDER = "Movies/KaraFeed/"

        val MIME_ALLOWLIST = mapOf(
            "jpg" to "image/jpeg",
            "jpeg" to "image/jpeg",
            "png" to "image/png",
            "gif" to "image/gif",
            "webp" to "image/webp",
            "avif" to "image/avif",
            "bmp" to "image/bmp",
            "webm" to "video/webm",
            "mp4" to "video/mp4",
            "m4v" to "video/mp4",
            "mov" to "video/quicktime",
            "ogv" to "video/ogg",
        )

        private val UNSAFE_NAME_CHARS = Regex("[^\\w.-]")
        private val BMP_DIB_SIZES = setOf(12, 40, 52, 56, 64, 108, 124)
        private val MP4_BRANDS = setOf(
            "isom", "iso2", "iso3", "iso4", "iso5", "iso6",
            "mp41", "mp42", "M4V ", "M4A ", "qt  ", "avc1",
            "mp71", "dash", "msdh", "msix", "3gp4", "3gp5", "3gp6", "f4v ",
        )

        internal fun sanitizeFileName(raw: String): Pair<String, String>? {
            val base = raw.trim().replace(UNSAFE_NAME_CHARS, "_")
            if (base.isEmpty() || base.startsWith(".") || base.contains("..")) return null
            val dot = base.lastIndexOf('.')
            if (dot <= 0 || dot == base.length - 1) return null
            val ext = base.substring(dot + 1).lowercase(Locale.ROOT)
            if (!MIME_ALLOWLIST.containsKey(ext)) return null
            val stem = base.substring(0, dot).trim('.', '-', '_').take(MAX_BASE_NAME_LEN).ifEmpty { "media" }
            return "$stem.$ext" to ext
        }

        internal fun matchesMagic(ext: String, h: ByteArray, len: Int): Boolean {
            fun ascii(offset: Int, s: String): Boolean {
                if (len < offset + s.length) return false
                for (i in s.indices) if (h[offset + i] != s[i].code.toByte()) return false
                return true
            }
            return when (ext) {
                "jpg", "jpeg" -> len >= 3 && (h[0].toInt() and 0xFF) == 0xFF && (h[1].toInt() and 0xFF) == 0xD8 && (h[2].toInt() and 0xFF) == 0xFF
                "png" -> len >= 8 && (h[0].toInt() and 0xFF) == 0x89 && ascii(1, "PNG") && h[4] == 0x0D.toByte() && h[5] == 0x0A.toByte() && h[6] == 0x1A.toByte() && h[7] == 0x0A.toByte()
                "gif" -> ascii(0, "GIF87a") || ascii(0, "GIF89a")
                "webp" -> ascii(0, "RIFF") && ascii(8, "WEBP")
                "bmp" -> {
                    if (len < 14 || !ascii(0, "BM")) false
                    else if (h[6] != 0.toByte() || h[7] != 0.toByte() || h[8] != 0.toByte() || h[9] != 0.toByte()) false
                    else if (len >= 18) {
                        val dibSize = (h[14].toInt() and 0xFF) or
                            ((h[15].toInt() and 0xFF) shl 8) or
                            ((h[16].toInt() and 0xFF) shl 16) or
                            ((h[17].toInt() and 0xFF) shl 24)
                        dibSize in BMP_DIB_SIZES
                    } else true
                }
                "avif" -> ascii(4, "ftyp") && (ascii(8, "avif") || ascii(8, "avis") || ascii(8, "mif1") || ascii(8, "msf1"))
                "mp4", "m4v", "mov" -> {
                    if (len < 12) false
                    else {
                        val boxSize = ((h[0].toInt() and 0xFF) shl 24) or
                            ((h[1].toInt() and 0xFF) shl 16) or
                            ((h[2].toInt() and 0xFF) shl 8) or
                            (h[3].toInt() and 0xFF)
                        if (boxSize < 8) false
                        else if (ascii(4, "ftyp")) {
                            val brand = String(h, 8, 4, StandardCharsets.US_ASCII)
                            brand in MP4_BRANDS
                        } else {
                            ascii(4, "moov") || ascii(4, "mdat") || ascii(4, "wide") || ascii(4, "free") || ascii(4, "skip")
                        }
                    }
                }
                "webm" -> len >= 4 && (h[0].toInt() and 0xFF) == 0x1A && (h[1].toInt() and 0xFF) == 0x45 && (h[2].toInt() and 0xFF) == 0xDF && (h[3].toInt() and 0xFF) == 0xA3
                "ogv" -> ascii(0, "OggS")
                else -> false
            }
        }

        /** Returns the sniffed MIME type for the same media kind (e.g. PNG named .jpg -> image/png). */
        internal fun detectMime(kind: String, header: ByteArray, len: Int, ext: String = ""): String? =
            // The name's own type first: MOV and MP4 start alike, and a type that does not fit the name can change it.
            if (matchesMagic(ext, header, len)) MIME_ALLOWLIST[ext]
            else MIME_ALLOWLIST.entries.firstOrNull { (ext, type) ->
                type.startsWith("$kind/") && matchesMagic(ext, header, len)
            }?.value
    }

    private val lock = Any()
    private val items = HashMap<Int, Item>()
    private val lastId = AtomicInteger(0)
    private var abandoned = false
    private var pageChanges = 0 // a save that began on an earlier page has nobody left to finish it

    private val activeTokenBytes = initialToken.toByteArray(StandardCharsets.UTF_8)

    private fun validToken(token: String?): Boolean = BridgeGuard.isValidToken(activeTokenBytes, token)

    /** Whether this app's album still holds the file; deleted and binned files do not count. */
    @JavascriptInterface
    fun exists(token: String?, name: String?): Boolean {
        if (!validToken(token) || name == null) return false
        val (safeName, ext) = sanitizeFileName(name) ?: return false
        val (collection, folder) = if (MIME_ALLOWLIST.getValue(ext).startsWith("image/")) {
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI to IMAGE_FOLDER
        } else {
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI to VIDEO_FOLDER
        }
        val activeResolver = resolver ?: return false
        return try {
            activeResolver.query(
                collection,
                arrayOf(MediaStore.MediaColumns._ID),
                "${MediaStore.MediaColumns.DISPLAY_NAME} = ? AND ${MediaStore.MediaColumns.RELATIVE_PATH} = ?",
                arrayOf(safeName, folder),
                null,
            )?.use { it.count > 0 } ?: false
        } catch (_: Exception) {
            false // saving a second copy beats refusing to save
        }
    }

    @JavascriptInterface
    fun begin(token: String?, name: String?): Int {
        if (!validToken(token) || name == null) return -1
        val (safeName, ext) = sanitizeFileName(name) ?: return -1
        val type = MIME_ALLOWLIST[ext] ?: return -1
        val now = SystemClock.elapsedRealtime()
        val stale = ArrayList<Item>()
        var canStart = false
        val page = synchronized(lock) {
            if (!abandoned) {
                val it = items.entries.iterator()
                while (it.hasNext()) {
                    val entry = it.next()
                    if (now - entry.value.lastActivityMs > SESSION_TTL_MS) {
                        stale.add(entry.value)
                        it.remove()
                    }
                }
                if (items.size < MAX_CONCURRENT) canStart = true
            }
            pageChanges
        }
        stale.forEach { finishItem(it, false) }
        if (!canStart) return -1
        val (collection, folder) = when {
            type.startsWith("image/") -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI to IMAGE_FOLDER
            type.startsWith("video/") -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI to VIDEO_FOLDER
            else -> return -1
        }
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, safeName)
            put(MediaStore.MediaColumns.MIME_TYPE, type)
            put(MediaStore.MediaColumns.RELATIVE_PATH, folder)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        var uri: Uri? = null
        var out: OutputStream? = null
        val activeResolver = resolver ?: return -1
        return try {
            uri = activeResolver.insert(collection, values) ?: return -1
            out = activeResolver.openOutputStream(uri) ?: throw IOException("no stream")
            val id = lastId.incrementAndGet()
            val item = Item(uri, out, type.substringBefore('/'), ext)
            val rejected = synchronized(lock) {
                if (abandoned || page != pageChanges || items.size >= MAX_CONCURRENT) true
                else {
                    items[id] = item
                    false
                }
            }
            if (rejected) {
                closeQuietly(out)
                delete(uri)
                -1
            } else {
                id
            }
        } catch (_: Exception) {
            out?.let(::closeQuietly)
            uri?.let(::delete)
            -1
        }
    }

    private fun rejectAndCleanup(id: Int, item: Item): Boolean {
        synchronized(item) { item.rejected = true }
        val removed = synchronized(lock) {
            if (items[id] === item) items.remove(id) else null
        }
        if (removed != null) finishItem(removed, false)
        return false
    }

    @JavascriptInterface
    fun append(token: String?, id: Int, base64: String?): Boolean {
        if (!validToken(token) || base64 == null) return false
        val item = synchronized(lock) { items[id] } ?: return false
        if (base64.length > MAX_BASE64_CHUNK_LEN) return rejectAndCleanup(id, item)
        val bytes = try {
            Base64.decode(base64, Base64.DEFAULT)
        } catch (_: Exception) {
            return rejectAndCleanup(id, item)
        }
        val now = SystemClock.elapsedRealtime()
        if (bytes.isEmpty()) {
            synchronized(item) { item.lastActivityMs = now }
            return true
        }
        val ok = synchronized(item) {
            item.lastActivityMs = now
            if (item.closed || item.rejected) return@synchronized false
            item.rejected = true // until this chunk is safely written
            if (item.bytesWritten + bytes.size > MAX_FILE_BYTES) return@synchronized false
            if (!item.headerChecked) {
                val copy = minOf(item.header.size - item.headerLen, bytes.size)
                System.arraycopy(bytes, 0, item.header, item.headerLen, copy)
                item.headerLen += copy
                if (item.headerLen >= item.header.size) {
                    item.headerChecked = true
                    item.detectedMime = detectMime(item.kind, item.header, item.headerLen, item.ext)
                    if (item.detectedMime == null) return@synchronized false
                }
            }
            try {
                item.out.write(bytes)
                item.bytesWritten += bytes.size
                item.rejected = false
                true
            } catch (_: Exception) {
                false
            }
        }
        if (!ok) return rejectAndCleanup(id, item)
        return true
    }

    @JavascriptInterface
    fun finish(token: String?, id: Int, complete: Boolean): Boolean {
        if (!validToken(token)) return false
        val item = synchronized(lock) { items.remove(id) } ?: return false
        return finishItem(item, complete)
    }

    private fun finishItem(item: Item, complete: Boolean): Boolean {
        var valid = complete
        synchronized(item) {
            if (!item.closed) {
                item.closed = true
                if (item.rejected || item.bytesWritten <= 0L) valid = false
                if (valid && !item.headerChecked) {
                    item.headerChecked = true
                    item.detectedMime = detectMime(item.kind, item.header, item.headerLen, item.ext)
                    if (item.detectedMime == null) valid = false
                }
                try {
                    item.out.flush()
                } catch (_: Exception) {
                    valid = false
                }
                try {
                    item.out.close()
                } catch (_: Exception) {
                    valid = false
                }
            } else {
                valid = false
            }
        }
        val published = valid && try {
            val defaultMime = MIME_ALLOWLIST[item.ext]
            val publishValues = ContentValues().apply {
                put(MediaStore.MediaColumns.IS_PENDING, 0)
                val detected = item.detectedMime
                if (detected != null && detected != defaultMime) {
                    put(MediaStore.MediaColumns.MIME_TYPE, detected)
                }
            }
            try {
                (resolver?.update(item.uri, publishValues, null, null) ?: 0) > 0
            } catch (_: IllegalArgumentException) {
                val fallbackValues = ContentValues().apply {
                    put(MediaStore.MediaColumns.IS_PENDING, 0)
                }
                (resolver?.update(item.uri, fallbackValues, null, null) ?: 0) > 0
            }
        } catch (_: Exception) {
            false
        }
        if (!published) delete(item.uri)
        return published
    }

    /**
     * Deletes orphaned IS_PENDING rows left behind if Android killed the process mid-download.
     * Only old ones: a second activity has its own MediaSaver, whose running saves are not in [items].
     */
    @Suppress("DEPRECATION") // setIncludePending works on every supported version; its replacement needs API 30
    fun cleanupOrphans() {
        val activeResolver = resolver ?: return
        val targets = listOf(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI to IMAGE_FOLDER,
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI to VIDEO_FOLDER,
        )
        for ((collection, folder) in targets) {
            val staleUris = ArrayList<Uri>()
            val oldest = System.currentTimeMillis() / 1000 - ORPHAN_AGE_SECONDS
            try {
                activeResolver.query(
                    MediaStore.setIncludePending(collection), // left out of results by default
                    arrayOf(MediaStore.MediaColumns._ID),
                    "${MediaStore.MediaColumns.RELATIVE_PATH} = ? AND ${MediaStore.MediaColumns.IS_PENDING} = 1" +
                        " AND ${MediaStore.MediaColumns.DATE_ADDED} < ?",
                    arrayOf(folder, oldest.toString()),
                    null,
                )?.use { cursor ->
                    val idCol = cursor.getColumnIndex(MediaStore.MediaColumns._ID)
                    while (idCol >= 0 && cursor.moveToNext()) {
                        staleUris.add(android.content.ContentUris.withAppendedId(collection, cursor.getLong(idCol)))
                    }
                }
            } catch (_: Exception) {
                continue
            }
            val activeUris = synchronized(lock) { items.values.map { it.uri }.toSet() }
            for (uri in staleUris) {
                if (uri !in activeUris) delete(uri)
            }
        }
    }

    /** Cancels in-flight downloads when navigating away without permanently disabling future saves. */
    fun cancelActive() {
        val pending = synchronized(lock) {
            pageChanges++
            val snapshot = items.values.toList()
            items.clear()
            snapshot
        }
        pending.forEach { finishItem(it, false) }
    }

    /** Permanently stops new downloads and removes unfinished files on Activity destruction. */
    fun abandon() {
        val pending = synchronized(lock) {
            abandoned = true
            val snapshot = items.values.toList()
            items.clear()
            snapshot
        }
        pending.forEach { finishItem(it, false) }
    }

    private fun closeQuietly(out: OutputStream) {
        try {
            out.close()
        } catch (_: Exception) {
        }
    }

    private fun delete(uri: Uri) {
        try {
            resolver?.delete(uri, null, null)
        } catch (_: Exception) {
        }
    }
}
