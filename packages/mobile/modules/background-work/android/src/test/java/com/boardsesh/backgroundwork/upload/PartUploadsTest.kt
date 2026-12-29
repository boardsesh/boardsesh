package com.boardsesh.backgroundwork.upload

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private const val PART = 1000L
private const val MINUTE = 60_000L
private val words = UploadWords("Posting to Boardsesh", "Posting your video", "Work in progress", "boardsesh://videos")
private val landed = PartAnswer.Status(200, "\"tag\"")

class PartUploadsTest {
    @get:Rule val folder = TemporaryFolder()

    /** One phone. `open` starts the app's process on it, and a second time it is a relaunch. */
    private inner class Phone : UploadHost, PartTransport {
        private val ledgers = File(folder.root, "ledgers-${System.nanoTime()}")
        var now = 1_000_000L
        var isOnScreen = true
        var takesJobs = true
        val jobs = mutableSetOf<UploadNetwork>()
        val runningJobs = mutableSetOf<UploadNetwork>()
        val plans = mutableMapOf<UploadNetwork, Long?>()
        val requests = linkedMapOf<Int, PartRequest>()
        val cancelled = mutableListOf<Int>()
        val told = mutableListOf<String>()
        var wakeIn: Long? = null
        lateinit var uploads: PartUploads

        init {
            open()
        }

        fun open() {
            requests.clear()
            wakeIn = null
            uploads = PartUploads(LedgerFiles(ledgers), this, this)
        }

        /** The process ends, and with it what it sent. The jobs are the system's. */
        fun kill() {
            isOnScreen = false
            runningJobs.clear()
            open()
        }

        fun runJob(network: UploadNetwork = UploadNetwork.ANY) {
            runningJobs += network
            uploads.lookAgain()
        }

        override fun now() = now
        override fun maySend(network: UploadNetwork) = isOnScreen || network in runningJobs
        override fun plan(network: UploadNetwork, nextGoIn: Long?) {
            plans[network] = nextGoIn
            if (nextGoIn == null) {
                jobs -= network
                runningJobs -= network
            } else if (takesJobs && maySend(network)) {
                jobs += network
            }
        }
        override fun isCovered(network: UploadNetwork) = network in jobs
        override fun wakeIn(milliseconds: Long) { wakeIn = milliseconds }
        override fun onChange(postId: String) { told += postId }
        override fun start(task: Int, request: PartRequest) { requests[task] = request }
        override fun cancel(task: Int) { if (requests.remove(task) != null) cancelled += task }

        val numbers get() = requests.values.map { it.number }
        fun ledger(id: String = "post", owner: String = "alex") = uploads.read(id, owner)?.ledger

        fun handOver(
            missing: List<Int>, id: String = "post", owner: String = "alex", lost: List<Int> = emptyList(), bytes: Long = 4 * PART,
            network: UploadNetwork = UploadNetwork.ANY, links: String = "1", lasts: Long = 60 * MINUTE,
        ) = uploads.handOver(
            UploadHandover(
                id, owner, "$id.mp4", bytes, PART, missing.map { HandedPart(it, "https://parts/$it?$links", it in lost) },
                network, now + lasts, listOf(1000, 3000), words,
            ),
        )

        fun answer(number: Int, answer: PartAnswer, id: String = "post") {
            val task = requests.entries.first { it.value.number == number && it.value.postId == id }.key
            requests.remove(task)
            uploads.ended(id, number, task, answer)
        }
    }

    @Test
    fun `sends two parts at a time until all are there`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2, 3, 4), bytes = 3500)
        assertEquals(listOf(1, 2), phone.numbers)
        assertEquals(true, phone.uploads.read("post", "alex")?.goesOnAlone)
        phone.answer(1, landed)
        assertEquals(listOf(2, 3), phone.numbers)
        assertNull(phone.ledger()!!.parts[0].url)
        assertEquals("\"tag\"", phone.ledger()!!.parts[0].tag)
        phone.answer(2, landed)
        val last = phone.requests.values.last()
        assertEquals(3000L to 500L, last.offset to last.length)
        phone.answer(3, landed)
        phone.answer(4, landed)
        assertTrue(phone.ledger()!!.isDone)
        assertTrue(phone.requests.isEmpty())
        assertTrue("the job is over", phone.jobs.isEmpty())
    }

    @Test
    fun `the job finishes it after the app was killed`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2, 3, 4))
        phone.answer(1, landed)
        phone.kill()
        phone.uploads.lookAgain()
        assertTrue("nothing goes out without a job", phone.requests.isEmpty())
        phone.runJob()
        assertEquals("what landed is not sent again", listOf(2, 3), phone.numbers)
        listOf(2, 3, 4).forEach { phone.answer(it, landed) }
        assertTrue(phone.ledger()!!.isDone)
        assertTrue(phone.runningJobs.isEmpty())
        phone.kill()
        assertTrue("and the next run of the app reads it", phone.ledger()!!.isDone)
    }

    @Test
    fun `a stopped job leaves the rest for the next one`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2, 3, 4))
        phone.isOnScreen = false
        phone.runJob()
        phone.runningJobs.clear()
        assertTrue(phone.uploads.jobStopped(UploadNetwork.ANY))
        assertEquals(2, phone.cancelled.size)
        assertEquals(0, phone.ledger()!!.failedTries)
        phone.runJob()
        assertEquals(listOf(1, 2), phone.numbers)
        listOf(1, 2, 3, 4).forEach { phone.answer(it, landed) }
        assertFalse(phone.uploads.jobStopped(UploadNetwork.ANY))
    }

    @Test
    fun `goes on by itself when a job stops with the app on screen`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2))
        assertTrue(phone.uploads.jobStopped(UploadNetwork.ANY))
        assertEquals(listOf(1, 2), phone.numbers)
    }

    @Test
    fun `the server decides what is missing`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2, 3, 4))
        phone.answer(1, landed)
        phone.answer(2, landed)
        val third = phone.requests.entries.first { it.value.number == 3 }.key
        // Part 1 is lost. Part 2 landed after the server was asked. Part 4 is there, and its answer got lost.
        phone.handOver(listOf(1, 2, 3), lost = listOf(1), links = "2")
        assertEquals(listOf(3, 1), phone.numbers)
        assertTrue("one on its way is left alone", third in phone.requests)
        assertEquals(listOf(2, 4), phone.ledger()!!.landed)
        phone.handOver(listOf(1, 2, 3), links = "3")
        assertEquals("handed over twice is handed over once", listOf(3, 1), phone.numbers)
    }

    @Test
    fun `another choice of network starts again under it`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2), network = UploadNetwork.UNMETERED)
        phone.handOver(listOf(1, 2), network = UploadNetwork.ANY)
        assertEquals(2, phone.cancelled.size)
        assertTrue(phone.requests.values.all { it.network == UploadNetwork.ANY })
        assertEquals(setOf(UploadNetwork.ANY), phone.jobs)
    }

    @Test
    fun `without a network it looks again and counts nothing`() {
        val phone = Phone()
        phone.handOver(listOf(1), network = UploadNetwork.UNMETERED)
        phone.answer(1, PartAnswer.NoNetwork)
        assertTrue(phone.requests.isEmpty())
        assertEquals(0, phone.ledger()!!.failedTries)
        assertEquals(PartUploads.LOOK_FOR_NETWORK_EVERY_MS, phone.wakeIn)
        phone.now += PartUploads.LOOK_FOR_NETWORK_EVERY_MS
        phone.uploads.lookAgain()
        assertEquals(listOf(1), phone.numbers)
    }

    @Test
    fun `waits longer after each go, and not at all once the climber is back`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2))
        phone.answer(1, PartAnswer.Status(503))
        phone.answer(2, PartAnswer.Broken("SocketException"))
        assertEquals("together they are one go", 1, phone.ledger()!!.failedTries)
        assertEquals(1000L, phone.wakeIn)
        phone.now += 1000
        phone.uploads.lookAgain()
        phone.answer(1, PartAnswer.Status(429))
        assertEquals(2, phone.ledger()!!.failedTries)
        phone.now += 3000
        phone.answer(2, PartAnswer.Broken("SocketException"))
        assertEquals("the last pause repeats", phone.now + 3000, phone.ledger()!!.notBefore)
        assertEquals("SocketException", phone.ledger()!!.parts[1].lastTrouble)
        phone.uploads.climberIsBack()
        assertEquals(listOf(1, 2), phone.numbers)
        phone.answer(1, landed)
        assertEquals(0, phone.ledger()!!.failedTries)
    }

    @Test
    fun `a part that is turned down ends it until there are new links`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2, 3))
        phone.answer(1, landed)
        phone.answer(2, PartAnswer.Status(404))
        assertEquals(UploadTrouble.REFUSED, phone.ledger()!!.trouble)
        assertTrue(phone.requests.isEmpty())
        assertTrue(phone.jobs.isEmpty())
        assertTrue("dead links are not kept", phone.ledger()!!.parts.all { it.url == null })
        phone.handOver(listOf(2, 3), links = "2")
        assertEquals(listOf(2, 3), phone.numbers)
        assertEquals(listOf(1, 4), phone.ledger()!!.landed)
    }

    @Test
    fun `old links are not tried`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2, 3), lasts = 10 * MINUTE)
        phone.answer(1, landed)
        phone.kill()
        phone.now += 11 * MINUTE
        phone.runJob()
        assertEquals(UploadTrouble.EXPIRED, phone.ledger()!!.trouble)
        assertTrue(phone.requests.isEmpty())
        assertTrue(phone.runningJobs.isEmpty())
        assertEquals(listOf(1, 4), phone.ledger()!!.landed)
    }

    @Test
    fun `a video that is gone ends it`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2))
        phone.answer(1, PartAnswer.FileGone)
        assertEquals(UploadTrouble.FILE_GONE, phone.ledger()!!.trouble)
        assertTrue(phone.requests.isEmpty())
    }

    @Test
    fun `accounts stay apart`() {
        val phone = Phone()
        phone.handOver(listOf(1), id = "hers")
        phone.handOver(listOf(1), id = "theirs", owner = "kim")
        assertNull(phone.ledger("hers", owner = "kim"))
        phone.uploads.clear("kim")
        assertEquals(listOf("theirs"), phone.uploads.postIds)
        assertEquals(listOf("theirs"), phone.requests.values.map { it.postId })
        phone.uploads.clear(null)
        assertTrue(phone.requests.isEmpty())
        assertTrue(phone.jobs.isEmpty())
        phone.kill()
        assertTrue("nothing is left on the phone", phone.uploads.postIds.isEmpty())
    }

    @Test
    fun `cancelled leaves nothing, and a late answer brings nothing back`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2))
        val task = phone.requests.keys.first()
        phone.uploads.cancel("post")
        assertTrue(phone.requests.isEmpty())
        phone.uploads.ended("post", 1, task, landed)
        assertNull(phone.ledger())
        assertTrue(phone.jobs.isEmpty())
    }

    @Test
    fun `without a job it still needs the app`() {
        val phone = Phone().apply { takesJobs = false }
        phone.handOver(listOf(1, 2))
        assertEquals(false, phone.uploads.read("post", "alex")?.goesOnAlone)
        assertEquals(listOf(1, 2), phone.numbers)
    }

    @Test
    fun `tells about bytes four times a second at most`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2))
        val task = phone.requests.keys.first()
        repeat(100) { step ->
            phone.now += 10
            phone.uploads.sent("post", task, step * 10L)
        }
        assertEquals(4, phone.told.size)
        assertEquals(990L, phone.uploads.read("post", "alex")?.inTheAir)
        // Parts 3 and 4 were there already.
        assertEquals(words to 2990.0 / 4000, phone.uploads.card(UploadNetwork.ANY))
        assertEquals(2000L, phone.uploads.bytesLeft(UploadNetwork.ANY))
    }
}
