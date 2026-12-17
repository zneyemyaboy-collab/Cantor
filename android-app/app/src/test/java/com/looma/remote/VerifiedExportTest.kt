package com.looma.remote

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.util.Base64
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class VerifiedExportTest {
    @get:Rule val temp = TemporaryFolder()
    private val id = "f".repeat(32)
    private fun start(n: Long, name: String = "../资料.pptx") =
        VerifiedExport.start(temp.root, id, 4, n, name)
    private fun encode(b: ByteArray) = Base64.getEncoder().encodeToString(b)

    @Test fun largeFileRoundTrip() {
        val chunk = ByteArray(256 * 1024) { (it % 251).toByte() }
        val total = chunk.size * 248L + 3
        val job = start(total)
        assertEquals("资料.pptx", job.name)
        val block = encode(chunk)
        var offset = 0L
        repeat(248) { offset = job.append(offset, block) }
        offset = job.append(offset, encode(chunk.copyOf(3)))
        job.seal(offset)
        val target = File(temp.root, "saved")
        target.outputStream().use { job.copyTo(it) }
        assertEquals(total, target.length())
        val expected = java.security.MessageDigest.getInstance("SHA-256")
        repeat(248) { expected.update(chunk) }
        expected.update(chunk, 0, 3)
        val actual = java.security.MessageDigest.getInstance("SHA-256")
        target.forEachBlock { bytes, size -> actual.update(bytes, 0, size) }
        assertArrayEquals(expected.digest(), actual.digest())
        job.discard()
        assertEquals(listOf(target), temp.root.listFiles()!!.toList())
    }

    @Test fun badBlocksAndCancelledExportsCannotPublish() {
        val job = start(3)
        val part = encode(byteArrayOf(1,2,3))
        assertThrows(IllegalStateException::class.java) { job.append(1, part) }
        assertThrows(IllegalArgumentException::class.java) { job.append(0, "!!!!") }
        assertThrows(IllegalArgumentException::class.java) { job.append(0, encode(ByteArray(262145))) }
        assertThrows(IllegalStateException::class.java) { job.seal(3) }
        job.append(0, part)
        assertThrows(IllegalStateException::class.java) { job.append(0, part) }
        job.seal(3)
        assertThrows(IOException::class.java) { job.copyTo(object : OutputStream() {
            override fun write(value: Int) { throw IOException("full") }
        }) }
        job.discard()
        assertThrows(IllegalStateException::class.java) { job.copyTo(ByteArrayOutputStream()) }
        assertTrue(temp.root.listFiles()!!.isEmpty())
    }

    @Test fun rejectEmptyOfficeFileAndUntrustedIds() {
        assertThrows(IllegalArgumentException::class.java) { start(0) }
        assertThrows(IllegalArgumentException::class.java) { VerifiedExport.start(temp.root,"bad",0,20,"x.txt") }
        val txt = start(0, "empty.txt")
        txt.append(0,"")
        txt.seal(0)
        txt.copyTo(ByteArrayOutputStream())
        txt.discard()
    }
}
