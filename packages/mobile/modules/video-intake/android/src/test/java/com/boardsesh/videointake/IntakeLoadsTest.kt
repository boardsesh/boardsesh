package com.boardsesh.videointake

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class IntakeLoadsTest {
    @get:Rule val sandbox = TemporaryFolder()

    private val pool = Executors.newCachedThreadPool()
    private val steps = LinkedBlockingQueue<Pair<Double?, Long>>()
    private var free = Long.MAX_VALUE
    private var isOffline = false
    private val files by lazy { IntakeFiles(sandbox.root) { free } }
    private val loads by lazy {
        IntakeLoads(files, pool, { null }, { isOffline }, { System.nanoTime() / 1_000_000 }) { _, _, fraction, bytes ->
            steps.add(fraction to bytes)
        }
    }

    @After
    fun stop() {
        pool.shutdownNow()
    }

    private class Clip(
        override val bytes: Long? = null,
        private val length: Long? = null,
        private val stream: () -> InputStream,
    ) : VideoSource {
        constructor(text: String) : this(stream = { text.byteInputStream() })

        val stopped = CountDownLatch(1)

        override fun open(onStop: (() -> Unit) -> Unit): OpenVideo {
            onStop(stopped::countDown)
            return OpenVideo(stream(), length, "mp4")
        }
    }

    /** Says a byte, then nothing until it may go on. */
    private class Slow : InputStream() {
        val isReading = CountDownLatch(1)
        val mayGoOn = CountDownLatch(1)
        private var count = 0

        override fun read() = -1

        override fun read(target: ByteArray, offset: Int, length: Int): Int {
            if (count++ == 0) return 1
            isReading.countDown()
            mayGoOn.await()
            return if (count == 2) 1 else -1
        }
    }

    private fun start(job: String, index: Int) = LinkedBlockingQueue<LoadResult>().also { loads.load(job, index, it::add) }

    private fun LinkedBlockingQueue<LoadResult>.next() = requireNotNull(poll(10, TimeUnit.SECONDS)) { "no answer" }

    private fun LinkedBlockingQueue<LoadResult>.video() = (next() as LoadResult.Loaded).video

    private fun LinkedBlockingQueue<LoadResult>.failure() = (next() as LoadResult.Failed).failure

    private fun open(vararg clips: VideoSource) = IntakeFiles.newId().also { loads.open(it, clips.toList()) }

    private fun filesOf(job: String) = files.folderOf(job)!!.list().orEmpty().toList()

    private fun waitForNoPartials(job: String) {
        repeat(100) {
            if (filesOf(job).none { it.endsWith(".part") }) return
            Thread.sleep(20)
        }
        throw AssertionError("a partial file stayed")
    }

    @Test
    fun parallelLoadsEachGetTheirOwnFile() {
        val job = open(*Array(8) { Clip("clip $it") })
        val answers = List(8) { start(job, it) }
        val videos = answers.map { it.video() }
        videos.forEachIndexed { index, video ->
            assertEquals("clip $index", video.file.readText())
            assertEquals(6, video.bytes)
        }
        assertEquals(8, filesOf(job).size)
        val again = start(job, 0).video()
        assertNotEquals(videos[0].file, again.file)
    }

    @Test
    fun whatIsNotThereIsLost() {
        val job = open(Clip("a"))
        for ((unknown, index) in listOf(job to 1, job to -1, IntakeFiles.newId() to 0, ".." to 0)) {
            assertEquals(IntakeFailure.LOST, start(unknown, index).failure())
        }
    }

    @Test
    fun aReleaseKeepsWhatWasTaken() {
        val job = open(Clip("a"), Clip("b"))
        val taken = File(sandbox.root, "taken.mp4")
        assertTrue(start(job, 0).video().file.renameTo(taken))
        start(job, 1).video()
        loads.release(job)
        loads.release(job)
        assertFalse(files.folderOf(job)!!.exists())
        assertTrue(taken.exists())
        assertEquals(IntakeFailure.LOST, start(job, 0).failure())
    }

    @Test
    fun aCancelAnswersAtOnceAndLeavesNoFile() {
        val slow = Slow()
        val clip = Clip(stream = { slow })
        val job = open(clip, Clip("other"))
        val first = start(job, 0)
        assertTrue(slow.isReading.await(10, TimeUnit.SECONDS))
        val joined = start(job, 0)
        loads.cancel(job, 1)
        assertNull(first.peek())
        loads.cancel(job, 0)
        assertEquals(IntakeFailure.CANCELLED, first.failure())
        assertEquals(IntakeFailure.CANCELLED, joined.failure())
        assertTrue(clip.stopped.await(0, TimeUnit.SECONDS))
        slow.mayGoOn.countDown()
        waitForNoPartials(job)
        assertEquals(emptyList<String>(), filesOf(job))
        assertNull(first.poll(50, TimeUnit.MILLISECONDS))
        assertEquals("other", start(job, 1).video().file.readText())
    }

    @Test
    fun aReleaseDuringACopyLeavesNoFolder() {
        val slow = Slow()
        val job = open(Clip(stream = { slow }))
        val answer = start(job, 0)
        assertTrue(slow.isReading.await(10, TimeUnit.SECONDS))
        loads.release(job)
        assertEquals(IntakeFailure.CANCELLED, answer.failure())
        slow.mayGoOn.countDown()
        pool.shutdown()
        assertTrue(pool.awaitTermination(10, TimeUnit.SECONDS))
        assertFalse(files.folderOf(job)!!.exists())
    }

    @Test
    fun aFailureCanBeTriedAgain() {
        var attempt = 0
        val job = open(Clip(stream = { if (attempt++ == 0) throw IOException("name.mp4") else "ok".byteInputStream() }))
        assertEquals(IntakeFailure.UNREADABLE, start(job, 0).failure())
        assertEquals("ok", start(job, 0).video().file.readText())
        assertEquals(1, filesOf(job).size)
    }

    @Test
    fun aFileThatEndsEarlyOrHasNothingIsUnreadable() {
        val job = open(Clip(length = 10, stream = { "short".byteInputStream() }), Clip(""))
        assertEquals(IntakeFailure.UNREADABLE, start(job, 0).failure())
        assertEquals(IntakeFailure.UNREADABLE, start(job, 1).failure())
        // The answer comes before the clean-up.
        waitForNoPartials(job)
        assertEquals(emptyList<String>(), filesOf(job))
    }

    /** A pipe has no length, so what the provider listed is all there is to compare with. */
    @Test
    fun aPipeThatEndsEarlyIsNoVideo() {
        val clip = { size: Int -> Clip(bytes = 1000, stream = { ByteArray(size).inputStream() }) }
        val job = open(clip(989), clip(990), clip(1000), clip(2000))
        assertEquals(IntakeFailure.UNREADABLE, start(job, 0).failure())
        // Listed sizes are sometimes rounded.
        assertEquals(990, start(job, 1).video().bytes)
        assertEquals(1000, start(job, 2).video().bytes)
        assertEquals(2000, start(job, 3).video().bytes)
        assertEquals(3, filesOf(job).size)
    }

    /** The provider listed the original and sends a smaller version. A lost connection ends somewhere else each time. */
    @Test
    fun aPipeThatEndsAtTheSameByteTwiceIsWhole() {
        val sizes = mutableListOf(300, 400, 400)
        val lost = Clip(bytes = 1000, length = 1000, stream = { ByteArray(400).inputStream() })
        val job = open(Clip(bytes = 1000, stream = { ByteArray(sizes.removeAt(0)).inputStream() }), lost, Clip(""))
        assertEquals(IntakeFailure.UNREADABLE, start(job, 0).failure())
        assertEquals(IntakeFailure.UNREADABLE, start(job, 0).failure())
        assertEquals(400, start(job, 0).video().bytes)
        // An exact length is not up for debate, and nothing is never a video.
        repeat(2) {
            assertEquals(IntakeFailure.UNREADABLE, start(job, 1).failure())
            assertEquals(IntakeFailure.UNREADABLE, start(job, 2).failure())
        }
    }

    @Test
    fun whatNoExceptionTellsThePhoneDoes() {
        val job = open(Clip(stream = { throw IOException() }), Clip(length = 10, stream = { "short".byteInputStream() }))
        isOffline = true
        assertEquals(IntakeFailure.OFFLINE, start(job, 0).failure())
        assertEquals(IntakeFailure.OFFLINE, start(job, 1).failure())
        val filling = open(
            Clip(stream = {
                free = 1
                throw IOException()
            }),
            Clip(stream = { throw SecurityException() }),
        )
        assertEquals(IntakeFailure.FULL, start(filling, 0).failure())
        free = Long.MAX_VALUE
        assertEquals(IntakeFailure.LOST, start(filling, 1).failure())
    }

    @Test
    fun aCopyStopsWhenThePhoneFillsUpMeanwhile() {
        val size = 200_000_000L
        free = IntakeFiles.RESERVE + size
        var given = 0L
        val endless = object : InputStream() {
            override fun read() = 0

            override fun read(target: ByteArray, offset: Int, length: Int): Int {
                given += length
                // Just what the rest of this copy needs is free, until something else takes a byte.
                free = IntakeFiles.RESERVE + size - given - if (given > 100_000_000) 1 else 0
                return length
            }
        }
        val job = open(Clip(bytes = size, stream = { endless }))
        assertEquals(IntakeFailure.FULL, start(job, 0).failure())
        assertTrue(given in 100_000_000..(2 * IntakeFiles.CHECK_EVERY + 1_000_000))
        assertEquals(emptyList<String>(), filesOf(job))
    }

    @Test
    fun aFullPhoneIsNotEvenAsked() {
        val full = IntakeLoads(IntakeFiles(sandbox.root) { 1 }, pool, { null }, { false }, { 0 }) { _, _, _, _ -> }
        val job = IntakeFiles.newId()
        full.open(job, listOf(Clip(stream = { throw AssertionError("opened") })))
        val answer = LinkedBlockingQueue<LoadResult>()
        full.load(job, 0, answer::add)
        assertEquals(IntakeFailure.FULL, answer.failure())
    }

    @Test
    fun progressIsRealBytesAndAFractionOnlyWithASize() {
        val slow = Slow()
        slow.mayGoOn.countDown()
        val job = open(Clip(bytes = 2, stream = { slow }), Clip("unknown size"))
        start(job, 0).video()
        assertEquals(0.5 to 1L, steps.poll(1, TimeUnit.SECONDS))
        start(job, 1).video()
        val step = steps.poll(1, TimeUnit.SECONDS)
        assertNotNull(step)
        assertNull(step!!.first)
        assertEquals(12L, step.second)
    }
}
