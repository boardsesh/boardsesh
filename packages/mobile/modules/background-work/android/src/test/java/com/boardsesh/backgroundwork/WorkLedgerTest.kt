package com.boardsesh.backgroundwork

import android.app.job.JobParameters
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
    private val card = WorkCard("Posting to Boardsesh", "Posting 1 of 2")

    private fun started(ledger: WorkLedger<Job>, title: String = "Posting to Boardsesh", line: String = "Getting ready"): Int {
        val (step, _) = ledger.begin(WorkCard(title, line))
        val id = (step as Begin.Schedule).id
        assertTrue(ledger.launched(id, job).keep)
        return id
    }

    @Test
    fun `answers yes only once the system started the job, with the notification first`() {
        val ledger = WorkLedger<Job>(firstId = 100)
        val (step, effects) = ledger.begin(WorkCard("Posting to Boardsesh", "Getting your video ready"))
        assertEquals(Begin.Schedule(101), step)
        assertEquals(emptyList<Effect<Job>>(), effects)
        assertFalse(ledger.isRunning)

        val start = ledger.launched(101, job)
        assertTrue(start.keep)
        assertEquals(
            listOf(
                Effect.Show(job, WorkCard("Posting to Boardsesh", "Getting your video ready"), 0),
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
        val (first, _) = ledger.begin(WorkCard("Posting to Boardsesh", "Getting ready"))
        val (second, waitEffects) = ledger.begin(WorkCard("Posting to Boardsesh", "Posting 1 of 2"))
        assertEquals(Begin.Wait((first as Begin.Schedule).id), second)
        // Not started yet: nothing to show, but the start shows the newest words.
        assertEquals(emptyList<Effect<Job>>(), waitEffects)
        val start = ledger.launched(first.id, job)
        assertEquals(Effect.Show(job, WorkCard("Posting to Boardsesh", "Posting 1 of 2"), 0), start.effects.first())

        val (third, runningEffects) = ledger.begin(WorkCard("Posting to Boardsesh", "Posting 2 of 2"))
        assertEquals(Begin.Running(first.id), third)
        assertEquals(listOf(Effect.Show(job, WorkCard("Posting to Boardsesh", "Posting 2 of 2"), 0)), runningEffects)
    }

    @Test
    fun `never moves the bar back, and shows only what changed`() {
        val ledger = WorkLedger<Job>()
        started(ledger, line = "Posting 1 of 2")
        assertEquals(listOf(Effect.Show(job, WorkCard("Posting to Boardsesh", "Posting 1 of 2"), 400)), ledger.update(0.4, card))
        assertEquals(emptyList<Effect<Job>>(), ledger.update(0.3, card))
        assertEquals(emptyList<Effect<Job>>(), ledger.update(0.4, card.copy(subtitle = "Posting 1 of 2")))
        assertEquals(emptyList<Effect<Job>>(), ledger.update(Double.NaN, card))
        // Other words show at once, still at the furthest point.
        assertEquals(listOf(Effect.Show(job, WorkCard("Posting to Boardsesh", "Waiting for Wi-Fi"), 400)), ledger.update(0.1, card.copy(subtitle = "Waiting for Wi-Fi")))
        assertEquals(listOf(Effect.Show(job, WorkCard("Posting to Boardsesh", "Waiting for Wi-Fi"), 1000)), ledger.update(7.0, card.copy(subtitle = "Waiting for Wi-Fi")))
    }

    @Test
    fun `says no when the system refuses, and forgets the job`() {
        val ledger = WorkLedger<Job>()
        val (step, _) = ledger.begin(WorkCard("a", "b"))
        val id = (step as Begin.Schedule).id
        assertEquals(listOf(Effect.Answer(id, begun = false)), ledger.refused(id))
        assertFalse(ledger.isRunning)
        // A late or stray start is turned down, without a notification.
        assertEquals(WorkLedger.Start<Job>(keep = false, effects = emptyList()), ledger.launched(id, job))
        // And the next one gets a number of its own.
        assertEquals(Begin.Schedule(id + 1), ledger.begin(WorkCard("a", "b")).first)
    }

    @Test
    fun `takes back a job that did not start in time, and turns it down if it starts later`() {
        val ledger = WorkLedger<Job>()
        val (step, _) = ledger.begin(WorkCard("a", "b"))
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
        assertEquals(emptyList<Effect<Job>>(), ledger.update(0.5, WorkCard("a", "b")))

        val (step, _) = ledger.begin(WorkCard("a", "b"))
        val id = (step as Begin.Schedule).id
        assertEquals(listOf(Effect.Cancel(id), Effect.Answer(id, begun = false)), ledger.end())
        assertFalse(ledger.launched(id, job).keep)
    }

    @Test
    fun `gives JS a moment to save after a stop, then tells it the job is over, and ignores a stale stop`() {
        val ledger = WorkLedger<Job>()
        val first = started(ledger)
        assertEquals(listOf(Effect.TellExpiring(first, StopReason.HEAT)), ledger.expired(first, StopReason.HEAT))
        // The job is over at once: nothing shows any more, and a second stop says nothing.
        assertFalse(ledger.isRunning)
        assertFalse(ledger.isCurrent(job))
        assertEquals(emptyList<Effect<Job>>(), ledger.update(0.9, card))
        assertEquals(emptyList<Effect<Job>>(), ledger.expired(first, StopReason.SYSTEM))
        assertEquals(listOf(Effect.Release(job), Effect.TellExpired(first, StopReason.HEAT)), ledger.flushed(first))
        // The moment that runs out after JS answered, and an end after that, find nothing to do.
        assertEquals(emptyList<Effect<Job>>(), ledger.flushed(first))
        assertEquals(emptyList<Effect<Job>>(), ledger.end())

        val second = started(ledger)
        assertEquals(emptyList<Effect<Job>>(), ledger.expired(first, StopReason.SYSTEM))
        assertTrue(ledger.isRunning)
        // A stop that comes after the app ended it says nothing either.
        ledger.end()
        assertEquals(emptyList<Effect<Job>>(), ledger.expired(second, StopReason.SYSTEM))
    }

    @Test
    fun `lets a stopped job go when JS ends it within its moment, without another word`() {
        val ledger = WorkLedger<Job>()
        val id = started(ledger)
        ledger.expired(id, StopReason.NETWORK)
        assertEquals(listOf(Effect.Release(job)), ledger.end())
        assertEquals(emptyList<Effect<Job>>(), ledger.flushed(id))
    }

    @Test
    fun `runs a new job while the last one is still saving`() {
        val ledger = WorkLedger<Job>()
        val first = started(ledger)
        ledger.expired(first, StopReason.SYSTEM)
        val other = Job("other")
        val second = (ledger.begin(card).first as Begin.Schedule).id
        assertTrue(ledger.launched(second, other).keep)
        assertEquals(listOf(Effect.Release(job), Effect.TellExpired(first, StopReason.SYSTEM)), ledger.flushed(first))
        assertTrue(ledger.isCurrent(other))
        assertEquals(listOf(Effect.Finish(other)), ledger.end())
    }

    @Test
    fun `shows a new button or tap target at once, and knows a tap for an old job`() {
        val ledger = WorkLedger<Job>()
        val id = started(ledger, line = "Posting 1 of 2")
        val withButton = card.copy(tapUrl = "com.boardsesh.app://my-attempts", action = WorkAction(ActionKind.PAUSE, "Pause"))
        assertEquals(listOf(Effect.Show(job, withButton, 0)), ledger.update(0.0, withButton))
        assertEquals(emptyList<Effect<Job>>(), ledger.update(0.0, withButton))
        assertEquals(listOf(Effect.Show(job, card, 0)), ledger.update(0.0, card))
        assertTrue(ledger.isRunning(id))
        assertFalse(ledger.isRunning(id + 1))
        ledger.end()
        assertFalse(ledger.isRunning(id))
    }

    @Test
    fun `says why the system stopped a job`() {
        assertEquals(StopReason.NETWORK, StopReason.of(JobParameters.STOP_REASON_CONSTRAINT_CONNECTIVITY, isHot = true))
        assertEquals(StopReason.USER, StopReason.of(JobParameters.STOP_REASON_USER, isHot = false))
        assertEquals(StopReason.HEAT, StopReason.of(JobParameters.STOP_REASON_DEVICE_STATE, isHot = true))
        // Battery saver and low memory have the same reason as heat.
        assertEquals(StopReason.SYSTEM, StopReason.of(JobParameters.STOP_REASON_DEVICE_STATE, isHot = false))
        assertEquals(StopReason.SYSTEM, StopReason.of(JobParameters.STOP_REASON_TIMEOUT, isHot = true))
        assertEquals(StopReason.SYSTEM, StopReason.of(999, isHot = false))
    }

    @Test
    fun `starts every job with a fresh bar`() {
        val ledger = WorkLedger<Job>()
        started(ledger)
        ledger.update(0.9, card)
        ledger.end()
        val (step, _) = ledger.begin(WorkCard("Posting to Boardsesh", "Posting your video"))
        val start = ledger.launched((step as Begin.Schedule).id, job)
        assertEquals(Effect.Show(job, WorkCard("Posting to Boardsesh", "Posting your video"), 0), start.effects.first())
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
        val (step, _) = ledger.begin(WorkCard("Posting to Boardsesh", "Getting ready"))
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
