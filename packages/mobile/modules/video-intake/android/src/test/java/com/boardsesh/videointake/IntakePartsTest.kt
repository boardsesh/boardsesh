package com.boardsesh.videointake

import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.net.UnknownHostException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class IntakePartsTest {
    @get:Rule val sandbox = TemporaryFolder()

    private class Numbered(val errno: Int) : IOException()

    private fun classify(failure: Throwable) = IntakeFailure.classify(failure) { (it as? Numbered)?.errno }

    @Test
    fun onlyKnownCausesGetTheirOwnCode() {
        assertEquals(IntakeFailure.FULL, classify(IOException(Numbered(28))))
        assertEquals(IntakeFailure.OFFLINE, classify(IOException(Numbered(101))))
        assertEquals(IntakeFailure.OFFLINE, classify(RuntimeException(UnknownHostException("a.example"))))
        assertEquals(IntakeFailure.LOST, classify(SecurityException("no access to content://a/b")))
        assertEquals(IntakeFailure.UNREADABLE, classify(FileNotFoundException("/a/name.mp4")))
        assertEquals(IntakeFailure.UNREADABLE, classify(Numbered(5)))
        assertEquals(IntakeFailure.UNREADABLE, classify(java.util.concurrent.CancellationException()))
        assertEquals(IntakeFailure.FULL, classify(IntakeException(IntakeFailure.FULL)))
        assertEquals(
            listOf("offline", "full", "unreadable", "cancelled", "lost"),
            IntakeFailure.entries.map { it.code },
        )
    }

    @Test
    fun aFileThatIsNotThereIsLookedForOnceMore() {
        var opened = 0
        val pauses = mutableListOf<Long>()
        val found = openPatiently(pauses::add) { if (opened++ == 0) throw FileNotFoundException() else "file" }
        assertEquals("file", found)
        assertEquals(1, pauses.size)
        assertThrows(FileNotFoundException::class.java) { openPatiently({}) { throw FileNotFoundException() } }
        assertThrows(SecurityException::class.java) {
            openPatiently({ throw AssertionError("waited") }) { throw SecurityException() }
        }
    }

    @Test
    fun aJobNeverNamesAnotherFolder() {
        val files = IntakeFiles(sandbox.root)
        val kept = File(sandbox.root, "keep").apply { writeText("a") }
        for (invalid in listOf("", ".", "..", "../keep", "a/b", IntakeFiles.newId() + "/..", "attempt-archive")) {
            assertNull(files.folderOf(invalid))
            files.remove(invalid)
        }
        val job = IntakeFiles.newId()
        assertEquals(File(sandbox.root, "VideoIntake"), files.folderOf(job)?.parentFile)
        files.remove(job)
        assertTrue(kept.exists())
    }

    @Test
    fun theReserveStaysFree() {
        val files = IntakeFiles(sandbox.root) { 600_000_000 }
        files.checkRoom(null)
        files.checkRoom(100_000_000)
        val failure = assertThrows(IntakeException::class.java) { files.checkRoom(100_000_001) }
        assertEquals(IntakeFailure.FULL, failure.failure)
    }

    @Test
    fun theExtensionComesFromTheType() {
        assertEquals("mov", IntakeFiles.extensionFor("video/quicktime"))
        assertEquals("mp4", IntakeFiles.extensionFor("video/mp4"))
        assertEquals("mp4", IntakeFiles.extensionFor("../../x"))
        assertEquals("mp4", IntakeFiles.extensionFor(null))
    }

    @Test
    fun atMostFourUpdatesASecond() {
        val throttle = ProgressThrottle()
        assertEquals(4, (0L until 1000L).count(throttle::isDue))
        assertEquals(0.5, ProgressThrottle.fraction(5, 10)!!, 0.0)
        assertEquals(1.0, ProgressThrottle.fraction(11, 10)!!, 0.0)
        assertNull(ProgressThrottle.fraction(5, null))
        assertNull(ProgressThrottle.fraction(5, 0))
    }

    @Test
    fun whatTheProviderLacksStaysUnknown() {
        val all = mapOf("_size" to 12L, "datetaken" to 34L, "duration" to 56L)
        assertEquals(
            mapOf<String, Any>("index" to 3, "bytes" to 12L, "takenMs" to 34L, "durationMs" to 56L),
            VideoDetails.read(all::get).toItem(3),
        )
        val some = mapOf("_size" to 12L, "datetaken" to 0L, "duration" to -1L)
        assertEquals(mapOf<String, Any>("index" to 0, "bytes" to 12L), VideoDetails.read(some::get).toItem(0))
        assertEquals(mapOf<String, Any>("index" to 0), VideoDetails.read { null }.toItem(0))
    }

    @Test
    fun aPendingPickSurvivesTheFileAndNamesNoOwner() {
        val file = File(sandbox.root, "video-intake")
        val ledger = PickLedger(file)
        assertEquals(PickRecord(), ledger.read())
        val owner = PickRecord.ownerKey("someone")
        val record = PickRecord(listOf("content://a/1", "content://a/2"), PendingPick(owner, 5, listOf("content://a/2")))
        ledger.write(record)
        assertEquals(record, ledger.read())
        assertFalse(file.readText().contains("someone"))
        ledger.write(PickRecord())
        assertFalse(file.exists())
        for (broken in listOf("", "x", "video-intake 2\ngrant a", "video-intake 1\npending a b\nitem c", "\u0000")) {
            assertEquals(PickRecord(), PickRecord.decode(broken))
        }
    }

    @Test
    fun aRestartGivesBackAllButThePendingPick() {
        val pending = PendingPick("a", 1_000, listOf("p"))
        val record = PickRecord(listOf("x", "p", "p", "y"), pending)
        assertEquals(PickRecord(listOf("p"), pending) to setOf("x", "y"), record.afterRestart(2_000))
        val dayLater = 1_000 + 24 * 60 * 60 * 1000L
        assertEquals(PickRecord() to setOf("x", "y", "p"), record.afterRestart(dayLater))
        // The clock was turned back.
        assertEquals(PickRecord() to setOf("x", "y", "p"), record.afterRestart(999))
    }

    @Test
    fun aVideoInTwoPicksKeepsItsPermissionUntilTheLast() {
        val record = PickRecord().adding(listOf("a", "b")).adding(listOf("b"))
        val (afterFirst, first) = record.releasing(listOf("a", "b"))
        assertEquals(setOf("a"), first)
        val (afterSecond, second) = afterFirst.releasing(listOf("b"))
        assertEquals(setOf("b"), second)
        assertEquals(PickRecord(), afterSecond)
    }
}
