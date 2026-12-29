package com.boardsesh.backgroundwork.upload

import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.File
import java.io.IOException
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class PartFilesTest {
    @get:Rule val folder = TemporaryFolder()

    private val ledger = PartLedger.of(
        UploadHandover(
            "11aa-22", "alex", "videos/a.mp4", 2500, 1000,
            listOf(HandedPart(2, "https://parts/2", false), HandedPart(3, "https://parts/3", false)), UploadNetwork.UNMETERED,
            5_000, listOf(1000, 3000), UploadWords("Title", "Line", "Channel", "boardsesh://videos"),
        ),
    )

    @Test
    fun `reads back what it wrote, with nothing on its way`() {
        val files = LedgerFiles(File(folder.root, "ledgers"))
        val waiting = ledger.started(2, 7).ended(2, 7, PartAnswer.Status(503), 100)!!
        files.save(waiting.started(3, 8))
        assertEquals(listOf(waiting.started(3, 8).forgetTasks()), files.load().ledgers)
        files.save(waiting.stop(UploadTrouble.EXPIRED))
        assertEquals(listOf(waiting.stop(UploadTrouble.EXPIRED)), files.load().ledgers)
        files.remove(ledger.postId)
        assertTrue(files.load().ledgers.isEmpty())
    }

    @Test
    fun `drops what it can't read, and one that was never finished`() {
        val root = folder.newFolder("ledgers")
        File(root, "broken.json").writeText("{")
        File(root, "newer.json").writeText("""{"version":2}""")
        File(root, "11aa-22.json.new").writeText("{")
        // Words and numbers that no version of this wrote.
        val files = LedgerFiles(root)
        for ((id, change) in listOf(
            "aa-1" to ("\"waiting\"" to "\"resting\""), "aa-2" to ("\"expired\"" to "\"bored\""), "aa-3" to ("2500" to "\"many\""),
        )) {
            files.save(ledger.copy(postId = id, trouble = UploadTrouble.EXPIRED))
            val file = File(root, "$id.json")
            val saved = file.readText()
            file.writeText(saved.replace(change.first, change.second).also { assertFalse(it == saved) })
        }
        assertTrue(files.load().ledgers.isEmpty())
        assertEquals(0, root.list()!!.size)
    }

    @Test
    fun `keeps one that the phone won't open now`() {
        val root = folder.newFolder("ledgers")
        val files = LedgerFiles(root)
        files.save(ledger)
        val file = File(root, "${ledger.postId}.json")
        file.setReadable(false)
        val found = files.load()
        assertTrue(found.ledgers.isEmpty())
        assertFalse(found.isWhole)
        file.setReadable(true)
        assertEquals(listOf(ledger), files.load().ledgers)
        assertTrue(files.load().isWhole)
        file.setReadable(false)
        files.removeAll()
        assertFalse("unless everything has to go", file.exists())
    }

    @Test
    fun `an id leads nowhere else`() {
        val files = LedgerFiles(folder.newFolder("ledgers"))
        assertThrows(IOException::class.java) { files.save(ledger.copy(postId = "../out")) }
        assertFalse(File(folder.root, "out.json").exists())
    }

    @Test
    fun `only the app's own files are sent`() {
        val home = folder.newFolder("files")
        // Where the app keeps a posted video (`kept-videos.ts`): `Paths.document`, which is this folder on Android.
        assertEquals("video-posts/alex/a.mp4", relativePath(home, File(home, "video-posts/alex/a.mp4")))
        assertNull("the cache folder is a sibling", relativePath(home, File(folder.newFolder("cache"), "a.mp4")))
        assertNull(relativePath(home, File(home, "../a.mp4")))
        assertNull(relativePath(home, File("/etc/hosts")))
        assertNull(relativePath(home, home))
    }

    @Test
    fun `reads one part out of the middle`() {
        val content = ByteArray(200_000) { (it % 251).toByte() }
        val video = folder.newFile("a.mp4").apply { writeBytes(content) }
        val part = ByteArrayOutputStream()
        copyPart(video, 1000, 150_000) { bytes, count -> part.write(bytes, 0, count) }
        assertArrayEquals(content.copyOfRange(1000, 151_000), part.toByteArray())
        assertThrows(EOFException::class.java) { copyPart(video, 150_000, 60_000) { _, _ -> } }
    }

    @Test
    fun `a refusal is for good, trouble passes`() {
        assertTrue(listOf(400, 403, 404).all(PartLedger::isRefusal))
        assertFalse(listOf(408, 425, 429, 500, 503, 302).any(PartLedger::isRefusal))
    }
}
