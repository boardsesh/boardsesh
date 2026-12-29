package com.boardsesh.backgroundwork.upload

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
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
        val ledgers = File(folder.root, "ledgers-${System.nanoTime()}")
        var now = 1_000_000L
        /** What the clock on the wall is ahead. */
        var clock = 1_700_000_000_000L
        val system = FakeJobs()
        val networks = UploadNetwork.entries.toMutableSet()
        val requests = linkedMapOf<Int, PartRequest>()
        val cancelled = mutableListOf<Int>()
        val told = mutableListOf<String>()
        var wakeIn: Long? = null
        lateinit var jobs: UploadJobs<Int>
        lateinit var uploads: PartUploads

        init {
            open()
        }

        fun open() {
            requests.clear()
            wakeIn = null
            jobs = UploadJobs(system)
            uploads = PartUploads(LedgerFiles(ledgers), this, this)
        }

        /** The process ends, and with it what it sent. The system has its jobs run again. */
        fun kill() {
            system.isOnScreen = false
            system.running.clear()
            open()
        }

        fun runJob(network: UploadNetwork = UploadNetwork.ANY) {
            val id = system.waiting.keys.first { UploadJobs.networkOf(it) == network }
            system.run(id)
            assertTrue(jobs.started(id, id))
            uploads.lookAgain()
        }

        fun stopJob(isByClimber: Boolean = false) {
            val id = system.running.first()
            system.running -= id
            if (jobs.stopped(id, isByClimber)) system.again(id)
            uploads.jobStopped()
        }

        fun lookAgainIn(milliseconds: Long) {
            now += milliseconds
            uploads.lookAgain()
        }

        fun comeBack() {
            system.isOnScreen = true
            jobs.climberIsBack()
            uploads.climberIsBack()
        }

        override fun now() = clock + now
        override fun elapsed() = now
        override fun maySend(network: UploadNetwork) = jobs.maySend(network)
        override fun plan(network: UploadNetwork, nextGoIn: Long?) = jobs.plan(network, nextGoIn)
        override fun isCovered(network: UploadNetwork) = jobs.isCovered(network)
        override fun wakeIn(milliseconds: Long) { wakeIn = milliseconds }
        override fun onChange(postId: String) { told += postId }
        override fun hasNetwork(network: UploadNetwork) = network in networks
        override fun start(task: Int, request: PartRequest) { requests[task] = request }
        override fun cancel(task: Int) { if (requests.remove(task) != null) cancelled += task }

        fun goesOnAlone(id: String = "post") = uploads.read(id, "alex")?.goesOnAlone
        val numbers get() = requests.values.map { it.number }
        fun ledger(id: String = "post", owner: String = "alex") = uploads.read(id, owner)?.ledger

        fun handOver(
            missing: List<Int>, id: String = "post", owner: String = "alex", lost: List<Int> = emptyList(), bytes: Long = 4 * PART,
            network: UploadNetwork = UploadNetwork.ANY, links: String = "1", lasts: Long = 60 * MINUTE,
        ) = uploads.handOver(
            UploadHandover(
                id, owner, "$id.mp4", bytes, PART, missing.map { HandedPart(it, "https://parts/$it?$links", it in lost) },
                network, now() + lasts, listOf(1000, 3000), words,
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
        assertEquals(true, phone.goesOnAlone())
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
        assertTrue("the job is over", phone.system.isEmpty)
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
        assertTrue(phone.system.isEmpty)
        phone.kill()
        assertTrue("and the next run of the app reads it", phone.ledger()!!.isDone)
    }

    @Test
    fun `a stopped job leaves the rest for the next one`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2, 3, 4))
        phone.system.isOnScreen = false
        phone.runJob()
        phone.stopJob()
        assertEquals(true, phone.goesOnAlone())
        assertEquals(2, phone.cancelled.size)
        assertEquals(0, phone.ledger()!!.failedTries)
        phone.runJob()
        assertEquals(listOf(1, 2), phone.numbers)
        listOf(1, 2, 3, 4).forEach { phone.answer(it, landed) }
        assertTrue(phone.system.isEmpty)
    }

    @Test
    fun `goes on by itself when a job stops with the app on screen`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2))
        phone.runJob()
        phone.stopJob()
        assertEquals(listOf(1, 2), phone.numbers)
        assertTrue("and nothing was started over", phone.cancelled.isEmpty())
    }

    @Test
    fun `after Stop it needs the app, and gets a new job once they are back`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2, 3, 4))
        phone.system.isOnScreen = false
        phone.runJob()
        phone.told.clear()
        phone.stopJob(isByClimber = true)
        assertTrue(phone.requests.isEmpty())
        assertTrue("no job the system knows nothing of", phone.system.isEmpty)
        assertEquals(false, phone.goesOnAlone())
        assertEquals("JavaScript hears of it", listOf("post"), phone.told)
        phone.lookAgainIn(MINUTE)
        assertTrue("and none before they are back", phone.system.isEmpty)
        phone.comeBack()
        assertEquals(listOf(1, 2), phone.numbers)
        assertEquals(true, phone.goesOnAlone())
        assertEquals(1, phone.system.waiting.size)
    }

    @Test
    fun `a job for Wi-Fi also sends what may go over anything`() {
        val phone = Phone()
        phone.handOver(listOf(1), id = "wifi", network = UploadNetwork.UNMETERED)
        phone.now += 1
        phone.handOver(listOf(1), id = "any")
        phone.kill()
        phone.runJob(UploadNetwork.UNMETERED)
        assertEquals(listOf("wifi", "any"), phone.requests.values.map { it.postId })
        phone.stopJob()
        assertTrue("and both end with it", phone.requests.isEmpty())
    }

    @Test
    fun `several videos go up one after the other`() {
        val phone = Phone()
        listOf("one", "two", "three").forEach { id ->
            phone.now += 1
            phone.handOver(listOf(1, 2, 3, 4), id)
        }
        val sent = mutableListOf<String>()
        while (phone.requests.isNotEmpty()) {
            val request = phone.requests.values.first()
            sent += request.postId
            phone.answer(request.number, landed, request.postId)
        }
        assertEquals(listOf("one", "two", "three").flatMap { id -> List(4) { id } }, sent)
        assertTrue(phone.system.isEmpty)
    }

    @Test
    fun `videos handed over at the same moment always go in the same order`() {
        val ids = listOf("e", "b", "d", "a", "c")
        listOf(ids, ids.reversed()).forEach { order ->
            val phone = Phone()
            phone.networks.clear()
            order.forEach { phone.handOver(listOf(1), it) }
            phone.networks += UploadNetwork.ANY
            phone.lookAgainIn(PartUploads.LOOK_FOR_NETWORK_EVERY_MS)
            val sent = mutableListOf<String>()
            while (phone.requests.isNotEmpty()) {
                sent += phone.requests.values.first().postId
                phone.answer(1, landed, sent.last())
            }
            assertEquals(ids.sorted(), sent)
        }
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
        assertEquals(setOf(UploadNetwork.ANY), phone.system.waiting.keys.map { UploadJobs.networkOf(it) }.toSet())
    }

    @Test
    fun `without a network it looks again and writes nothing`() {
        val phone = Phone()
        phone.networks -= UploadNetwork.UNMETERED
        phone.handOver(listOf(1), network = UploadNetwork.UNMETERED)
        assertTrue("a job is there for when they are gone", phone.goesOnAlone() == true)
        val before = phone.ledger()
        phone.lookAgainIn(PartUploads.LOOK_FOR_NETWORK_EVERY_MS)
        assertSame("nothing was started to find that out", before, phone.ledger())
        assertEquals(PartUploads.LOOK_FOR_NETWORK_EVERY_MS, phone.wakeIn)
        phone.networks += UploadNetwork.UNMETERED
        phone.lookAgainIn(PartUploads.LOOK_FOR_NETWORK_EVERY_MS)
        assertEquals(listOf(1), phone.numbers)
    }

    @Test
    fun `a network that goes just then counts nothing either`() {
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
        phone.comeBack()
        assertEquals(listOf(1, 2), phone.numbers)
        phone.answer(1, landed)
        assertEquals(0, phone.ledger()!!.failedTries)
    }

    @Test
    fun `a changed clock or a restart of the phone is no pause`() {
        val phone = Phone()
        phone.handOver(listOf(1), lasts = 24 * 60 * MINUTE)
        phone.answer(1, PartAnswer.Status(503))
        phone.clock -= 5 * 60 * MINUTE
        phone.lookAgainIn(1000)
        assertEquals("the clock went back five hours", listOf(1), phone.numbers)
        phone.answer(1, PartAnswer.Status(503))
        phone.now = 10
        phone.kill()
        phone.runJob()
        assertEquals("the phone counts from zero again", listOf(1), phone.numbers)
    }

    @Test
    fun `a part that is turned down ends it until there are new links`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2, 3))
        phone.answer(1, landed)
        phone.answer(2, PartAnswer.Status(404))
        assertEquals(UploadTrouble.REFUSED, phone.ledger()!!.trouble)
        assertTrue(phone.requests.isEmpty())
        assertTrue(phone.system.isEmpty)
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
        assertTrue(phone.system.isEmpty)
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
    fun `stops when its ledger can't be saved, and saves it at the next thing that happens`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2, 3))
        phone.ledgers.setWritable(false)
        phone.answer(1, landed)
        assertEquals(UploadTrouble.PHONE_FULL, phone.ledger()!!.trouble)
        assertTrue("nothing goes on that nobody can write down", phone.requests.isEmpty())
        fun saved() = LedgerFiles(phone.ledgers).load().ledgers.single()
        assertTrue("the old one is still there", saved().parts[0].url != null)
        phone.ledgers.setWritable(true)
        phone.uploads.lookAgain()
        assertEquals(phone.ledger(), saved())
        assertTrue("and no link is left", saved().parts.all { it.url == null })
        assertEquals(listOf(1, 4), saved().landed)
        phone.handOver(listOf(2, 3), links = "2")
        assertEquals(listOf(2, 3), phone.numbers)
    }

    @Test
    fun `starts nothing when that can't be saved`() {
        val phone = Phone()
        phone.networks.clear()
        phone.handOver(listOf(1, 2))
        phone.ledgers.setWritable(false)
        phone.networks += UploadNetwork.ANY
        phone.lookAgainIn(PartUploads.LOOK_FOR_NETWORK_EVERY_MS)
        assertEquals(UploadTrouble.PHONE_FULL, phone.ledger()!!.trouble)
        assertTrue(phone.requests.isEmpty())
        phone.ledgers.setWritable(true)
    }

    @Test
    fun `a ledger that can't be read now is found later`() {
        val phone = Phone()
        phone.handOver(listOf(1, 2))
        phone.handOver(listOf(1), id = "theirs", owner = "kim")
        val files = phone.ledgers.listFiles()!!
        files.forEach { it.setReadable(false) }
        phone.kill()
        phone.runJob()
        assertTrue(phone.requests.isEmpty())
        assertEquals("a job stays for it", PartUploads.UNREAD_AGAIN_MS, phone.system.waiting.values.first().startsIn)
        phone.uploads.clear("alex")
        files.forEach { it.setReadable(true) }
        phone.runJob()
        assertEquals("what was cleared meanwhile is gone", listOf("post"), phone.uploads.postIds)
        assertEquals(listOf(1, 2), phone.numbers)

        files.forEach { it.setReadable(false) }
        phone.kill()
        phone.uploads.clear(null)
        assertFalse("signed out, all of them go", phone.ledgers.exists())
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
        assertTrue(phone.system.isEmpty)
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
        assertTrue(phone.system.isEmpty)
    }

    @Test
    fun `without a job it still needs the app`() {
        val phone = Phone().apply { system.takesJobs = false }
        phone.handOver(listOf(1, 2))
        assertEquals(false, phone.goesOnAlone())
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
