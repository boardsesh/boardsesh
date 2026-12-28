package com.boardsesh.backgroundwork

import com.boardsesh.backgroundwork.WorkLedger.Begin
import com.boardsesh.backgroundwork.WorkLedger.Effect
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WorkLedgerTest {
    private class Job(val name: String) {
        override fun toString() = name
    }

    private val job = Job("job")

    private fun started(ledger: WorkLedger<Job>, title: String = "Posting to Boardsesh", line: String = "Getting ready"): Int {
        val (step, _) = ledger.begin(title, line)
        val id = (step as Begin.Schedule).id
        assertTrue(ledger.launched(id, job).keep)
        return id
    }

    @Test
    fun `answers yes only once the system started the job, with the notification first`() {
        val ledger = WorkLedger<Job>(firstId = 100)
        val (step, effects) = ledger.begin("Posting to Boardsesh", "Getting your video ready")
        assertEquals(Begin.Schedule(101), step)
        assertEquals(emptyList<Effect<Job>>(), effects)
        assertFalse(ledger.isRunning)

        val start = ledger.launched(101, job)
        assertTrue(start.keep)
        assertEquals(
            listOf(
                Effect.Show(job, "Posting to Boardsesh", "Getting your video ready", 0),
                Effect.Hold(job),
                Effect.Answer(101, begun = true),
            ),
            start.effects,
        )
        assertTrue(ledger.isRunning)
    }

    @Test
    fun `runs one job at a time and gives later callers the same one`() {
        val ledger = WorkLedger<Job>()
        val (first, _) = ledger.begin("Posting to Boardsesh", "Getting ready")
        val (second, waitEffects) = ledger.begin("Posting to Boardsesh", "Posting 1 of 2")
        assertEquals(Begin.Wait((first as Begin.Schedule).id), second)
        // Not started yet: nothing to show, but the start shows the newest words.
        assertEquals(emptyList<Effect<Job>>(), waitEffects)
        val start = ledger.launched(first.id, job)
        assertEquals(Effect.Show(job, "Posting to Boardsesh", "Posting 1 of 2", 0), start.effects.first())

        val (third, runningEffects) = ledger.begin("Posting to Boardsesh", "Posting 2 of 2")
        assertEquals(Begin.Running(first.id), third)
        assertEquals(listOf(Effect.Show(job, "Posting to Boardsesh", "Posting 2 of 2", 0)), runningEffects)
    }

    @Test
    fun `never moves the bar back, and shows only what changed`() {
        val ledger = WorkLedger<Job>()
        started(ledger, line = "Posting 1 of 2")
        assertEquals(listOf(Effect.Show(job, "Posting to Boardsesh", "Posting 1 of 2", 400)), ledger.update(0.4, null, null))
        assertEquals(emptyList<Effect<Job>>(), ledger.update(0.3, null, null))
        assertEquals(emptyList<Effect<Job>>(), ledger.update(0.4, null, "Posting 1 of 2"))
        assertEquals(emptyList<Effect<Job>>(), ledger.update(Double.NaN, null, null))
        // Other words show at once, still at the furthest point.
        assertEquals(listOf(Effect.Show(job, "Posting to Boardsesh", "Waiting for Wi-Fi", 400)), ledger.update(0.1, null, "Waiting for Wi-Fi"))
        assertEquals(listOf(Effect.Show(job, "Posting to Boardsesh", "Waiting for Wi-Fi", 1000)), ledger.update(7.0, null, null))
    }

    @Test
    fun `says no when the system refuses, and forgets the job`() {
        val ledger = WorkLedger<Job>()
        val (step, _) = ledger.begin("a", "b")
        val id = (step as Begin.Schedule).id
        assertEquals(listOf(Effect.Answer(id, begun = false)), ledger.refused(id))
        assertFalse(ledger.isRunning)
        // A late or stray start is turned down, without a notification.
        assertEquals(WorkLedger.Start<Job>(keep = false, effects = emptyList()), ledger.launched(id, job))
        // And the next one gets a number of its own.
        assertEquals(Begin.Schedule(id + 1), ledger.begin("a", "b").first)
    }

    @Test
    fun `takes back a job that did not start in time, and turns it down if it starts later`() {
        val ledger = WorkLedger<Job>()
        val (step, _) = ledger.begin("a", "b")
        val id = (step as Begin.Schedule).id
        assertEquals(listOf(Effect.Cancel(id), Effect.Answer(id, begun = false)), ledger.timedOut(id))
        assertFalse(ledger.launched(id, job).keep)
        // A timeout for a job that started meanwhile, or for an older one, does nothing.
        val next = started(ledger)
        assertEquals(emptyList<Effect<Job>>(), ledger.timedOut(next))
        assertEquals(emptyList<Effect<Job>>(), ledger.timedOut(id))
        assertTrue(ledger.isRunning)
    }

    @Test
    fun `ends a running job, and one that has not started yet`() {
        val ledger = WorkLedger<Job>()
        started(ledger)
        assertEquals(listOf(Effect.Finish(job)), ledger.end())
        assertFalse(ledger.isRunning)
        assertEquals(emptyList<Effect<Job>>(), ledger.end())
        assertEquals(emptyList<Effect<Job>>(), ledger.update(0.5, "a", "b"))

        val (step, _) = ledger.begin("a", "b")
        val id = (step as Begin.Schedule).id
        assertEquals(listOf(Effect.Cancel(id), Effect.Answer(id, begun = false)), ledger.end())
        assertFalse(ledger.launched(id, job).keep)
    }

    @Test
    fun `tells JS when the system stops the current job, and ignores a stale stop`() {
        val ledger = WorkLedger<Job>()
        val first = started(ledger)
        assertEquals(listOf(Effect.Release(job), Effect.TellExpired(first)), ledger.expired(first))
        assertFalse(ledger.isRunning)
        // Nothing to finish after a stop: the system ended it.
        assertEquals(emptyList<Effect<Job>>(), ledger.end())

        val second = started(ledger)
        assertEquals(emptyList<Effect<Job>>(), ledger.expired(first))
        assertTrue(ledger.isRunning)
        // A stop that comes after the app ended it says nothing either.
        ledger.end()
        assertEquals(emptyList<Effect<Job>>(), ledger.expired(second))
    }

    @Test
    fun `starts every job with a fresh bar`() {
        val ledger = WorkLedger<Job>()
        started(ledger)
        ledger.update(0.9, null, null)
        ledger.end()
        val (step, _) = ledger.begin("Posting to Boardsesh", "Posting your video")
        val start = ledger.launched((step as Begin.Schedule).id, job)
        assertEquals(Effect.Show(job, "Posting to Boardsesh", "Posting your video", 0), start.effects.first())
    }

    @Test
    fun `turns down a job launched with no begin in this process, and shows nothing`() {
        val ledger = WorkLedger<Job>(firstId = 100)
        assertTrue(ledger.isIdle)
        val start = ledger.launched(101, job)
        assertFalse(start.keep)
        assertEquals(emptyList<Effect<Job>>(), start.effects)
        assertFalse(ledger.isRunning)
        assertTrue(ledger.isIdle)
    }

    @Test
    fun `knows which job runs now, so a late notification for an ended one is dropped`() {
        val ledger = WorkLedger<Job>()
        started(ledger)
        assertTrue(ledger.isCurrent(job))
        assertFalse(ledger.isCurrent(Job("other")))
        ledger.end()
        assertFalse(ledger.isCurrent(job))
    }

    @Test
    fun `tells the system the bytes only while running, and never less sent`() {
        val ledger = WorkLedger<Job>()
        val (step, _) = ledger.begin("Posting to Boardsesh", "Getting ready")
        assertEquals(emptyList<Effect<Job>>(), ledger.transferred(1_000, 10))
        ledger.launched((step as Begin.Schedule).id, job)
        // Nothing known and nothing sent is where every job starts: nothing to tell.
        assertEquals(emptyList<Effect<Job>>(), ledger.transferred(WorkLedger.UNKNOWN_BYTES, 0))
        assertEquals(listOf(Effect.Transfer(job, 1_000L, 200L)), ledger.transferred(1_000, 200))
        assertEquals(emptyList<Effect<Job>>(), ledger.transferred(1_000, 200))
        // A late count never takes back what was sent.
        assertEquals(emptyList<Effect<Job>>(), ledger.transferred(1_000, 100))
        assertEquals(listOf(Effect.Transfer(job, WorkLedger.UNKNOWN_BYTES, 300L)), ledger.transferred(250, 300))
        ledger.end()
        assertEquals(emptyList<Effect<Job>>(), ledger.transferred(1_000, 900))
    }

    @Test
    fun `counts whole units of a thousand`() {
        val progress = WorkProgress()
        assertEquals(1, progress.advance(0.0019))
        assertEquals(null, progress.advance(0.001))
        assertEquals(WorkProgress.TOTAL, progress.advance(1.0))
        assertEquals(null, progress.advance(Double.POSITIVE_INFINITY))
    }
}
