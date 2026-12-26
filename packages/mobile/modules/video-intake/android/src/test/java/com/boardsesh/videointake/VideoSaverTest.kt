package com.boardsesh.videointake

import java.io.File
import java.io.IOException
import java.util.concurrent.Callable
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class VideoSaverTest {
    @get:Rule val sandbox = TemporaryFolder()

    /** Neither an Exception nor caught by the saver: the app is simply gone. */
    private class AppEnded : Error()

    private class Entry(var text: String = "", var state: Gallery.State = Gallery.State.UNPUBLISHED)

    private inner class Phone : Gallery {
        val entries = LinkedHashMap<String, Entry>()
        var step = 0
        var endsAt = -1
        var isRefusing = false
        var onWrite = {}
        private var ids = 0

        private fun mayEnd() {
            if (++step == endsAt) throw AppEnded()
        }

        private fun <Value> between(work: () -> Value): Value {
            mayEnd()
            return work().also { mayEnd() }
        }

        override fun stateOf(uri: String) = entries[uri]?.state ?: Gallery.State.MISSING

        override fun reserve(name: String, mimeType: String, takenMs: Long) = between {
            "content://media/external_primary/video/media/${++ids}".also { entries[it] = Entry() }
        }

        override fun unpublished() = entries.filterValues { it.state == Gallery.State.UNPUBLISHED }.keys.toList()

        override fun write(uri: String, source: File) = between {
            onWrite()
            entries.getValue(uri).text = source.readText().take(2)
            mayEnd()
            if (isRefusing) throw IOException()
            entries.getValue(uri).text = source.readText()
        }

        override fun publish(uri: String) = between {
            entries.getValue(uri).state = Gallery.State.PUBLISHED
            true
        }

        override fun dropUnpublished(uri: String) {
            if (stateOf(uri) == Gallery.State.UNPUBLISHED) entries.remove(uri)
        }

        val published get() = entries.filterValues { it.state == Gallery.State.PUBLISHED }
    }

    private val phone = Phone()
    private val journal by lazy { File(sandbox.root, "video-saves") }
    private lateinit var take: File
    private var room = Long.MAX_VALUE

    private val saver get() = VideoSaver(phone, SaveJournal(journal), { if (it > room) throw IntakeException(IntakeFailure.FULL) }, { "Boardsesh $it" })

    @Before
    fun film() {
        take = sandbox.newFile("take.mp4").apply { writeText("a whole take") }
    }

    @Test
    fun theSameKeyIsTheSameVideoUntilItsLinkIsStored() {
        val first = saver.save("key", take, 5)
        assertEquals(first, saver.save("key", take, 5))
        assertEquals(1, phone.entries.size)
        assertEquals("a whole take", phone.published.getValue(first).text)
        assertTrue("the file stays", take.exists())
        assertFalse(saver.save("another", take, 5) == first)
        saver.forget("key")
        saver.forget("never saved")
        assertFalse(saver.save("key", take, 5) == first)
    }

    @Test
    fun whereverTheAppEndsThereIsOneWholeVideoInTheEnd() {
        // Counts the places where it can end, then ends it once in each.
        saver.save("count", take, 5)
        val places = phone.step
        assertTrue("$places", places >= 7)
        for (place in 1..places) {
            phone.entries.clear()
            journal.delete()
            phone.step = 0
            phone.endsAt = place
            assertThrows(AppEnded::class.java) { saver.save("key", take, 5) }
            phone.endsAt = -1
            val saved = saver.save("key", take, 5)
            assertEquals("ended at $place", listOf(saved), phone.entries.keys.toList())
            assertEquals("a whole take", phone.published.getValue(saved).text)
        }
    }

    @Test
    fun aSaveThatIsAskedForAgainWaitsForTheFirstOne() {
        val isWriting = CountDownLatch(1)
        val mayGoOn = CountDownLatch(1)
        phone.onWrite = {
            isWriting.countDown()
            mayGoOn.await(5, TimeUnit.SECONDS)
        }
        val pool = Executors.newFixedThreadPool(2)
        // Each with a saver of its own, as the two modules around a reload of JS have.
        val first = pool.submit(Callable { saver.save("key", take, 5) })
        assertTrue(isWriting.await(5, TimeUnit.SECONDS))
        val again = pool.submit(Callable { saver.save("key", take, 5) })
        assertThrows(TimeoutException::class.java) { again.get(200, TimeUnit.MILLISECONDS) }
        mayGoOn.countDown()
        assertEquals(first.get(5, TimeUnit.SECONDS), again.get(5, TimeUnit.SECONDS))
        assertEquals(listOf(first.get()), phone.entries.keys.toList())
        pool.shutdown()
    }

    @Test
    fun aVideoThatTheClimberDeletedIsSavedAgain() {
        val first = saver.save("key", take, 5)
        phone.entries.remove(first)
        val again = saver.save("key", take, 5)
        assertFalse(first == again)
        assertEquals(listOf(again), phone.published.keys.toList())
    }

    @Test
    fun aFailureLeavesNothingBehind() {
        phone.isRefusing = true
        assertThrows(IOException::class.java) { saver.save("key", take, 5) }
        assertTrue(phone.entries.isEmpty())
        phone.isRefusing = false
        room = 3
        val full = assertThrows(IntakeException::class.java) { saver.save("key", take, 5) }
        assertEquals(LibraryFailure.FULL, LibraryFailure.of(full) { null })
        assertTrue(phone.entries.isEmpty())
        // Nothing may reach the library while nobody can write down where it went.
        room = Long.MAX_VALUE
        journal.delete()
        journal.mkdir()
        assertThrows(IOException::class.java) { saver.save("key", take, 5) }
        assertTrue(phone.published.isEmpty())
    }

    @Test
    fun aJournalFromElsewhereIsNotTakenForAnEmptyOne() {
        journal.writeText("video-saves 2\n")
        assertThrows(IOException::class.java) { saver.save("key", take, 5) }
        assertTrue(phone.entries.isEmpty())
    }

    @Test
    fun theTypeComesFromTheFile() {
        assertEquals("video/quicktime", VideoSaver.mimeTypeFor(File("a.MOV")))
        assertEquals("video/mp4", VideoSaver.mimeTypeFor(File("a.mp4")))
        assertEquals("video/mp4", VideoSaver.mimeTypeFor(File("a")))
    }
}
