package com.looma.remote

import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream
import java.util.Base64

/** Private staging only. Neither paths nor content URIs are accepted from JS. */
internal class VerifiedExport private constructor(
    val id: String,
    val generation: Int,
    val name: String,
    val total: Long,
    private val file: File
) {
    private var written = 0L
    @Volatile private var cancelled = false
    private var sealed = false

    @Synchronized fun append(offset: Long, encoded: String): Long {
        check(!cancelled && !sealed && offset == written && encoded.length <= 349528)
        val part = Base64.getDecoder().decode(encoded)
        require(part.size <= 256 * 1024 && part.size.toLong() <= total - offset)
        require(part.isNotEmpty() || total == 0L)
        check(file.length() == written)
        FileOutputStream(file, true).use { it.write(part) }
        written += part.size
        check(file.length() == written)
        return written
    }

    @Synchronized fun seal(offset: Long) {
        check(!cancelled && !sealed && offset == total && written == total && file.length() == total)
        sealed = true
    }

    fun copyTo(output: OutputStream) {
        check(sealed && !cancelled && file.length() == total)
        file.inputStream().use { input ->
            val buffer = ByteArray(128 * 1024)
            var copied = 0L
            while (true) {
                check(!cancelled)
                val n = input.read(buffer)
                if (n < 0) break
                check(n > 0 && copied + n <= total)
                output.write(buffer, 0, n)
                copied += n
            }
            output.flush()
            check(!cancelled && copied == total)
        }
    }

    fun discard() {
        cancelled = true
        synchronized(this) { file.delete() }
    }

    companion object {
        fun start(dir: File, id: String, generation: Int, total: Long, rawName: String): VerifiedExport {
            require(id.matches(Regex("[0-9a-f]{32}")) && rawName.length in 1..512)
            val name = rawName.substringAfterLast('/').substringAfterLast('\\')
                .replace(Regex("[\\p{Cntrl}<>:\"|?*\\u202a-\\u202e]"), "_").trim().trim('.')
            require(name.isNotBlank() && (total > 0 || (total == 0L &&
                name.substringAfterLast('.', "").lowercase() in setOf("txt","csv","log","md"))))
            check(dir.isDirectory || dir.mkdirs())
            val cutoff = System.currentTimeMillis() - 24L * 3600 * 1000
            dir.listFiles()?.filter { it.name.startsWith("export-") && it.lastModified() < cutoff }
                ?.forEach { it.delete() }
            require(total <= (dir.usableSpace - 16L * 1024 * 1024).coerceAtLeast(0))
            return VerifiedExport(id, generation, name, total, File.createTempFile("export-", ".part", dir))
        }
    }
}
