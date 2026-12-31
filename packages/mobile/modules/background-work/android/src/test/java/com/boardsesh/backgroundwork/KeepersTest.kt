package com.boardsesh.backgroundwork

import com.boardsesh.backgroundwork.WorkLedger.Effect
import com.boardsesh.backgroundwork.WorkLedger.Keepers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** What the app may believe about each keeper, and how one that was refused or lost is asked for again. */
class KeepersTest {
    private class Job

    private val job = Job()
    private val service = Job()
    private val card = WorkCard("Boardsesh", "2 things to do")
    private val upload = setOf(WorkNeed.TRANSFER)
    private val copies = setOf(WorkNeed.DATA)
    private val both = upload + copies
    private val gap = WorkLedger.FRONT_RETRY_GAP_MS

    private fun keepers(held: Set<Keeper> = emptySet(), asked: Set<Keeper> = emptySet()) = Keepers(held, asked)
    private fun List<Effect<Job>>.ticket(keeper: Keeper) =
        filterIsInstance<Effect.Ask>().single { it.keeper == keeper }.ticket

    /** The job runs and the service was refused. */
    private fun withoutService(ledger: WorkLedger<Job>) {
        val effects = ledger.begin(card, both).second
        ledger.refused(Keeper.SERVICE, effects.ticket(Keeper.SERVICE))
        assertTrue(ledger.launched(Keeper.JOB, effects.ticket(Keeper.JOB), job).keep)
    }

    @Test
    fun `tells a refused service from the job that runs`() {
        val ledger = WorkLedger<Job>()
        assertEquals(keepers(), ledger.keepers)
        val (begin, effects) = ledger.begin(card, both)
        assertEquals(keepers(asked = setOf(Keeper.JOB, Keeper.SERVICE)), ledger.keepers)
        // The answer is yes with the job. Whether that is enough depends on the work.
        val start = ledger.launched(Keeper.JOB, effects.ticket(Keeper.JOB), job)
        assertTrue(start.effects.contains(Effect.Answer(begin.id, begun = true)))
        assertEquals(keepers(setOf(Keeper.JOB), setOf(Keeper.SERVICE)), ledger.keepers)
        ledger.timedOut(Keeper.SERVICE, effects.ticket(Keeper.SERVICE))
        assertEquals(keepers(setOf(Keeper.JOB)), ledger.keepers)
    }

    @Test
    fun `asks for a refused service again when the app is in front`() {
        val ledger = WorkLedger<Job>()
        withoutService(ledger)
        val ticket = ledger.cameToFront(1_000).ticket(Keeper.SERVICE)
        assertEquals(keepers(setOf(Keeper.JOB), setOf(Keeper.SERVICE)), ledger.keepers)
        assertTrue(ledger.launched(Keeper.SERVICE, ticket, service).keep)
        assertEquals(keepers(setOf(Keeper.JOB, Keeper.SERVICE)), ledger.keepers)
    }

    @Test
    fun `asks again also when the start was too late, and for a job that lost its network`() {
        val ledger = WorkLedger<Job>()
        val effects = ledger.begin(card, both).second
        val tickets = listOf(Keeper.JOB, Keeper.SERVICE).associateWith { effects.ticket(it) }
        ledger.timedOut(Keeper.JOB, tickets.getValue(Keeper.JOB))
        ledger.launched(Keeper.SERVICE, tickets.getValue(Keeper.SERVICE), service)
        val again = ledger.cameToFront(0).ticket(Keeper.JOB)
        ledger.launched(Keeper.JOB, again, job)
        ledger.expired(Keeper.JOB, again, StopReason.NETWORK)
        assertTrue(ledger.cameToFront(gap).ticket(Keeper.JOB) > again)
    }

    @Test
    fun `asks at most once in ten seconds, unless the climber asks`() {
        val ledger = WorkLedger<Job>()
        withoutService(ledger)
        ledger.refused(Keeper.SERVICE, ledger.cameToFront(5_000).ticket(Keeper.SERVICE))
        assertEquals(emptyList<Effect<Job>>(), ledger.cameToFront(5_000 + gap - 1))
        ledger.refused(Keeper.SERVICE, ledger.retry().ticket(Keeper.SERVICE))
        ledger.cameToFront(5_000 + gap).ticket(Keeper.SERVICE)
    }

    @Test
    fun `asks for nothing with nothing missing, on its way or at work`() {
        val ledger = WorkLedger<Job>()
        assertEquals(emptyList<Effect<Job>>(), ledger.cameToFront(0) + ledger.retry())
        val ticket = ledger.begin(card, copies).second.ticket(Keeper.SERVICE)
        assertEquals(emptyList<Effect<Job>>(), ledger.cameToFront(0) + ledger.retry())
        ledger.launched(Keeper.SERVICE, ticket, service)
        assertEquals(emptyList<Effect<Job>>(), ledger.cameToFront(0) + ledger.retry())
        // Looking without asking doesn't use up the ten seconds.
        ledger.refused(Keeper.JOB, ledger.update(0.0, card, both).ticket(Keeper.JOB))
        ledger.cameToFront(1).ticket(Keeper.JOB)
    }

    @Test
    fun `holds nothing once the system stopped the task, while the app still saves`() {
        val ledger = WorkLedger<Job>()
        val ticket = ledger.begin(card, copies).second.ticket(Keeper.SERVICE)
        ledger.launched(Keeper.SERVICE, ticket, service)
        ledger.expired(Keeper.SERVICE, ticket, StopReason.SYSTEM)
        assertEquals(keepers(), ledger.keepers)
        // What the hub looks at to clear a notification that was posted just then.
        assertFalse(ledger.isHeld)
        assertFalse(ledger.isCurrent(service))
        assertEquals(emptyList<Effect<Job>>(), ledger.cameToFront(gap))
    }

    @Test
    fun `stops a service that hears nothing for ten minutes`() {
        val watch = ServiceWatch(startedAt = 1_000)
        assertEquals(ServiceWatch.STALL_MS, watch.left(1_000))
        watch.heard(61_000)
        assertEquals(60_000L, watch.left(1_000 + ServiceWatch.STALL_MS))
        assertEquals(0L, watch.left(61_000 + ServiceWatch.STALL_MS))
        assertEquals(0L, watch.left(Long.MAX_VALUE / 2))
    }

    @Test
    fun `stops a service after six hours however much it says`() {
        val watch = ServiceWatch(startedAt = 0)
        val end = ServiceWatch.LONGEST_MS
        watch.heard(end - 5_000)
        assertEquals(5_000L, watch.left(end - 5_000))
        watch.heard(end)
        assertEquals(0L, watch.left(end))
    }
}
