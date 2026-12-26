package com.boardsesh.attemptstorage

import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.file.Files
import java.util.UUID
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class AttemptFilesTest {
    @get:Rule val sandbox = TemporaryFolder()

    @Test
    fun onlyOwnerFilesAreAddressable() {
        val first = AttemptFiles(sandbox.root, "a".repeat(64))
        val second = AttemptFiles(sandbox.root, "2".repeat(64))
        val movie = File(first.directory, "capture.mp4").apply { writeText("abc") }
        assertEquals(movie.canonicalFile, first.local(movie.toURI().toString()))
        assertThrows(AttemptException::class.java) { AttemptFiles(sandbox.root, "../other") }
        assertThrows(AttemptException::class.java) { second.local(movie.toURI().toString()) }
        assertThrows(AttemptException::class.java) { first.local(first.grant.toURI().toString()) }
        val link = File(second.directory, "link")
        Files.createSymbolicLink(link.toPath(), movie.toPath())
        assertThrows(AttemptException::class.java) { second.local(link.toURI().toString()) }
    }

    @Test
    fun providerPathsAreNeverInterpretedAsFilenames() {
        val id = UUID.randomUUID().toString()
        assertTrue(AttemptFiles.accepts("$id.mp4"))
        assertTrue(AttemptFiles.accepts("$id.1234567890123.json"))
        for (invalid in listOf("../$id.mp4", "$id.json", "$id..json", "$id.a.json", "attempts.db", "a.mp4")) {
            assertFalse(AttemptFiles.accepts(invalid))
        }
    }

    @Test
    fun cancellingRemovesOnlyThisMoviesPartialRevisions() {
        val id = UUID.randomUUID()
        val another = UUID.randomUUID()
        val documents = setOf(
            ".partial-$id.1.json", ".partial-$id.2.json", ".partial-$another.1.json",
            "$id.1.json", ".partial-$id.bad.json", ".partial-$id.1.json.bak",
        )
        assertEquals(
            listOf(".partial-$id.1.json", ".partial-$id.2.json", ".partial-$id.mp4", "$id.mp4"),
            AttemptFiles.removalTargets("$id.mp4", documents),
        )
        assertEquals(
            listOf(".partial-$id.2.json", "$id.2.json"),
            AttemptFiles.removalTargets("$id.2.json", documents),
        )
    }

    @Test
    fun streamingDigestAndManifestLimit() {
        val output = ByteArrayOutputStream()
        val digest = AttemptFiles.transfer("abc".byteInputStream(), output, limit = 3)
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", digest)
        assertEquals("abc", output.toString())
        val failure = assertThrows(AttemptException::class.java) {
            AttemptFiles.transfer(ByteArray(64 * 1024 + 1).inputStream(), limit = 64 * 1024)
        }
        assertEquals(AttemptFailure.TRANSFER, failure.failure)
    }
}
