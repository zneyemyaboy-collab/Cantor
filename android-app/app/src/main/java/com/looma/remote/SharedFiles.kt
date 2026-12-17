package com.looma.remote

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.net.URLDecoder
import java.util.concurrent.ThreadLocalRandom

internal const val MAX_SHARED_FILES = 10
// Never exceed the WebView's safe integer range or consume the last free disk space.
private const val MAX_EXACT_BYTES = 9_007_199_254_740_991L
private const val FREE_RESERVE = 16L * 1024L * 1024L
private const val MAX_READ_CHUNK_BYTES = 1024 * 1024
private const val SHARED_EXPIRE_MS = 2L * 3600L * 1000L
private val SHARE_TOKEN_RE = Regex("^sh_[0-9_]{6,48}$")
private val BAD_FILENAME_CHARS_RE = Regex("[<>:\"/\\\\|?*\\x00-\\x1f]+")

internal data class StagedSharedFile(
    val token: String,
    val name: String,
    val mime: String,
    val size: Long
)

internal data class StagedSharePayload(
    val title: String,
    val text: String,
    val files: List<StagedSharedFile>,
    val skipped: Int
) {
    fun toJson(): String {
        val arr = JSONArray()
        for (f in files) {
            arr.put(
                JSONObject().apply {
                    put("token", f.token)
                    put("name", f.name)
                    put("mime", f.mime)
                    put("size", f.size)
                }
            )
        }
        return JSONObject().apply {
            put("title", title)
            put("text", text)
            put("files", arr)
            put("skipped", skipped)
        }.toString()
    }
}

internal fun isValidShareToken(token: String): Boolean = SHARE_TOKEN_RE.matches(token)

internal fun ensureSharedInboxDir(context: Context): File {
    val dir = File(context.filesDir, "shared_inbox")
    if (!dir.exists()) {
        runCatching { dir.mkdirs() }
    }
    return dir
}

internal fun cleanupExpiredSharedFiles(dir: File) {
    val cutoffMs = System.currentTimeMillis() - SHARED_EXPIRE_MS
    val children = runCatching { dir.listFiles() }.getOrNull() ?: return
    for (file in children) {
        if (file.isFile && file.lastModified() in 1L until cutoffMs) {
            runCatching { file.delete() }
        }
    }
}

internal fun sanitizeSharedName(raw: String, fallback: String): String {
    val cleaned = raw.trim()
        .replace(BAD_FILENAME_CHARS_RE, "_")
        .replace(Regex("\\s+"), " ")
    if (cleaned.isEmpty() || cleaned == "." || cleaned == "..") return fallback
    return if (cleaned.length > 120) cleaned.substring(0, 120) else cleaned
}

internal fun guessMimeFromName(name: String, fallbackMime: String): String {
    val lower = name.lowercase()
    return when {
        lower.endsWith(".png") -> "image/png"
        lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
        lower.endsWith(".webp") -> "image/webp"
        lower.endsWith(".gif") -> "image/gif"
        lower.endsWith(".mp4") -> "video/mp4"
        lower.endsWith(".mov") -> "video/quicktime"
        lower.endsWith(".mp3") -> "audio/mpeg"
        lower.endsWith(".m4a") -> "audio/mp4"
        lower.endsWith(".pdf") -> "application/pdf"
        lower.endsWith(".pptx") -> "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        lower.endsWith(".ppt") -> "application/vnd.ms-powerpoint"
        lower.endsWith(".docx") -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        lower.endsWith(".doc") -> "application/msword"
        lower.endsWith(".xlsx") -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        lower.endsWith(".xls") -> "application/vnd.ms-excel"
        lower.endsWith(".zip") -> "application/zip"
        lower.endsWith(".txt") || lower.endsWith(".md") -> "text/plain"
        lower.endsWith(".html") || lower.endsWith(".htm") -> "text/html"
        fallbackMime.isNotBlank() && fallbackMime != "*/*" -> fallbackMime
        else -> "application/octet-stream"
    }
}

private fun shareCombinedText(payload: StagedSharePayload): String =
    (payload.title + "\n" + payload.text).trim()

// The WebView may still be loading when the next system share arrives.
internal fun mergeShares(first: StagedSharePayload, next: StagedSharePayload): StagedSharePayload {
    val files = first.files.toMutableList()
    var skipped = maxOf(0, first.skipped) + maxOf(0, next.skipped)
    var bytes = files.sumOf { it.size }
    for (f in next.files) {
        if (files.size < MAX_SHARED_FILES &&
            f.size in 1L..(MAX_EXACT_BYTES - bytes)
        ) {
            files.add(f)
            bytes += f.size
        } else {
            skipped++
        }
    }
    val text = (shareCombinedText(first) + "\n\n" + shareCombinedText(next)).trim()
    return StagedSharePayload(title = "", text = text, files = files, skipped = skipped)
}

internal fun isShareIntent(intent: Intent?): Boolean {
    if (intent == null) return false
    val action = intent.action ?: return false
    if (action == Intent.ACTION_SEND || action == Intent.ACTION_SEND_MULTIPLE) return true
    if (action == Intent.ACTION_VIEW) {
        val scheme = intent.data?.scheme?.lowercase().orEmpty()
        return scheme == "content" || scheme == "file"
    }
    return false
}

private fun queryUriMeta(resolver: ContentResolver, uri: Uri): Pair<String, Long> {
    var displayName = ""
    var reportedSize = -1L
    runCatching {
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (nameIdx >= 0 && !cursor.isNull(nameIdx)) {
                    displayName = cursor.getString(nameIdx).orEmpty().trim()
                }
                val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                    reportedSize = cursor.getLong(sizeIdx)
                }
            }
        }
    }
    if (displayName.isEmpty()) {
        val rawSeg = uri.lastPathSegment.orEmpty()
        displayName = runCatching { URLDecoder.decode(rawSeg, "UTF-8") }.getOrDefault(rawSeg)
            .substringAfterLast('/')
            .substringAfterLast(':')
            .trim()
    }
    return displayName to reportedSize
}

private fun copySharedUri(
    resolver: ContentResolver,
    uri: Uri,
    dst: File,
    limit: Long,
    reportedSize: Long
): Long {
    val cap = minOf(limit, (dst.parentFile?.usableSpace ?: 0L) - FREE_RESERVE)
    if (cap <= 0L) return 0L
    if (reportedSize > 0L && reportedSize > cap) return 0L

    var saved = 0L
    try {
        val input = resolver.openInputStream(uri) ?: return 0L
        BufferedInputStream(input, 65_536).use { bis ->
            FileOutputStream(dst).use { fos ->
                val buf = ByteArray(65_536)
                var total = 0L
                while (true) {
                    val read = bis.read(buf)
                    if (read < 0) break
                    if (read == 0) continue
                    total += read
                    if (total > cap) {
                        total = 0L
                        break
                    }
                    fos.write(buf, 0, read)
                }
                fos.flush()
                if (total > 0L && (reportedSize <= 0L || total == reportedSize)) {
                    saved = total
                }
            }
        }
        if (saved > 0L && dst.length() != saved) {
            saved = 0L
        }
    } catch (_: Exception) {
        saved = 0L
    } finally {
        if (saved <= 0L) {
            runCatching { dst.delete() }
        }
    }
    return saved
}

private fun getParcelableUri(intent: Intent, key: String): Uri? {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        intent.getParcelableExtra(key, Uri::class.java)
    } else {
        @Suppress("DEPRECATION")
        intent.getParcelableExtra(key)
    }
}

private fun getParcelableUriList(intent: Intent, key: String): List<Uri> {
    val list = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        intent.getParcelableArrayListExtra(key, Uri::class.java)
    } else {
        @Suppress("DEPRECATION")
        intent.getParcelableArrayListExtra(key)
    }
    return list?.filterNotNull().orEmpty()
}

internal fun extractShareFromIntent(context: Context, intent: Intent, inboxDir: File): StagedSharePayload {
    cleanupExpiredSharedFiles(inboxDir)
    val resolver = context.contentResolver
    val action = intent.action.orEmpty()
    val subject = (intent.getStringExtra(Intent.EXTRA_SUBJECT)
        ?: intent.getStringExtra(Intent.EXTRA_TITLE)
        ?: "").trim()
    val extraText = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.trim().orEmpty()
    val fallbackMime = intent.type.orEmpty().trim()

    val uris = LinkedHashSet<Uri>()
    when (action) {
        Intent.ACTION_SEND -> {
            getParcelableUri(intent, Intent.EXTRA_STREAM)?.let { uris.add(it) }
            intent.clipData?.let { clip ->
                for (i in 0 until clip.itemCount) {
                    clip.getItemAt(i)?.uri?.let { uris.add(it) }
                }
            }
        }
        Intent.ACTION_SEND_MULTIPLE -> {
            uris.addAll(getParcelableUriList(intent, Intent.EXTRA_STREAM))
            intent.clipData?.let { clip ->
                for (i in 0 until clip.itemCount) {
                    clip.getItemAt(i)?.uri?.let { uris.add(it) }
                }
            }
        }
        Intent.ACTION_VIEW -> {
            intent.data?.let { uris.add(it) }
        }
    }

    val files = mutableListOf<StagedSharedFile>()
    var skipped = 0
    var remaining = MAX_EXACT_BYTES
    var index = 0
    for (uri in uris) {
        if (files.size >= MAX_SHARED_FILES || remaining <= 0L) {
            skipped++
            continue
        }
        val (displayName, reportedSize) = queryUriMeta(resolver, uri)
        val rawName = if (displayName.contains('.')) {
            displayName
        } else if (subject.isNotEmpty() && subject.contains('.')) {
            subject
        } else {
            displayName
        }
        val safeName = sanitizeSharedName(rawName, "shared-file-${index + 1}")
        val resolvedMime = runCatching { resolver.getType(uri).orEmpty() }.getOrDefault("")
            .ifBlank { fallbackMime }
        val token = "sh_${System.currentTimeMillis()}_${index}_${ThreadLocalRandom.current().nextInt(10_000, 99_999)}"
        val dst = File(inboxDir, "$token.bin")
        val copied = copySharedUri(resolver, uri, dst, remaining, reportedSize)
        if (copied > 0L) {
            files.add(
                StagedSharedFile(
                    token = token,
                    name = safeName,
                    mime = guessMimeFromName(safeName, resolvedMime),
                    size = copied
                )
            )
            remaining -= copied
        } else {
            skipped++
        }
        index++
    }

    val title = if (subject.isNotEmpty() && subject != extraText && files.isEmpty()) subject else ""
    if (files.isEmpty() && extraText.isEmpty() && title.isEmpty() && skipped == 0) {
        skipped = 1
    }
    return StagedSharePayload(title = title, text = extraText, files = files, skipped = skipped)
}

internal fun readSharedFileChunk(inboxDir: File, rawToken: String, offset: Double, length: Double): String {
    val token = rawToken.trim()
    if (!isValidShareToken(token)) return ""
    if (!offset.isFinite() || offset < 0.0 || !length.isFinite()) return ""
    val safeOffset = offset.toLong()
    val safeLen = length.toInt().coerceIn(0, MAX_READ_CHUNK_BYTES)
    if (safeLen <= 0) return ""
    val target = File(inboxDir, "$token.bin")
    if (!target.isFile) return ""
    return try {
        RandomAccessFile(target, "r").use { raf ->
            if (safeOffset >= raf.length()) return ""
            raf.seek(safeOffset)
            val buf = ByteArray(safeLen)
            val read = raf.read(buf, 0, safeLen)
            if (read <= 0) return ""
            Base64.encodeToString(buf, 0, read, Base64.NO_WRAP)
        }
    } catch (_: Exception) {
        ""
    }
}

internal fun releaseSharedFiles(inboxDir: File, tokensJson: String) {
    val arr = runCatching { JSONArray(tokensJson) }.getOrNull() ?: return
    for (i in 0 until arr.length()) {
        val token = arr.optString(i).trim()
        if (!isValidShareToken(token)) continue
        runCatching { File(inboxDir, "$token.bin").delete() }
    }
}
