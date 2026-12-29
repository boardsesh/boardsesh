package com.boardsesh.backgroundwork

import com.boardsesh.backgroundwork.WorkLedger.Effect
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Which of the transfer job and the foreground service run, and how one takes over from the other. */
class HandOverTest {
    private class Job(val name: String) {
        override fun toString() = name
    }

    private val job = Job("job")
    private val service = Job("service")
    private val card = WorkCard("Boardsesh", "2 things to do")

    private val upload = setOf(WorkNeed.TRANSFER)
    private val cut = setOf(WorkNeed.MEDIA)
    private val both = upload + cut

    private fun List<Effect<Job>>.asks() = filterIsInstance<Effect.Ask>()
    private fun List<Effect<Job>>.ticket(keeper: Keeper) = asks().single { it.keeper == keeper }.ticket
    private fun show(job: Job, id: Int, needs: Set<WorkNeed>, isShared: Boolean) =
        Effect.Show(job, WorkLedger.Shown(id, card, 0, needs), isShared)

    /** A task with everything it asked for running. */
    private class Task(val id: Int, val jobTicket: Int?, val serviceTicket: Int?)

    private fun started(ledger: WorkLedger<Job>, needs: Set<WorkNeed>): Task {
        val (begin, effects) = ledger.begin(card, needs)
        val tickets = effects.asks().associate { it.keeper to it.ticket }
        tickets[Keeper.JOB]?.let { assertTrue(ledger.launched(Keeper.JOB, it, job).keep) }
        tickets[Keeper.SERVICE]?.let { assertTrue(ledger.launched(Keeper.SERVICE, it, service).keep) }
        return Task(begin.id, tickets[Keeper.JOB], tickets[Keeper.SERVICE])
    }

    @Test
    fun `runs the service for local work, the job for transfers, and both for both`() {
        assertEquals(setOf(Keeper.JOB), Keeper.wantedFor(upload))
        assertEquals(setOf(Keeper.SERVICE), Keeper.wantedFor(cut))
        assertEquals(setOf(Keeper.SERVICE), Keeper.wantedFor(setOf(WorkNeed.DATA)))
        assertEquals(setOf(Keeper.JOB, Keeper.SERVICE), Keeper.wantedFor(both))
        // Work that says nothing, or something this version doesn't know, is a transfer.
        assertEquals(upload, WorkNeed.of(emptyList()))
        assertEquals(upload, WorkNeed.of(listOf("telepathy")))
        assertEquals(both, WorkNeed.of(listOf("media", "transfer")))
    }

    @Test
    fun `names the kind of service that each Android version has`() {
        val data = setOf(WorkNeed.DATA)
        assertEquals(listOf(0, 0), listOf(ServiceTypes.of(cut, 28), ServiceTypes.of(data, 24)))
        assertEquals(listOf(ServiceTypes.DATA_SYNC, ServiceTypes.DATA_SYNC), listOf(ServiceTypes.of(cut, 34), ServiceTypes.of(data, 29)))
        assertEquals(ServiceTypes.MEDIA_PROCESSING, ServiceTypes.of(cut, 35))
        assertEquals(ServiceTypes.DATA_SYNC, ServiceTypes.of(data, 36))
        // An upload beside a cut is named as well: the service covers it when the job loses its network.
        assertEquals(ServiceTypes.MEDIA_PROCESSING or ServiceTypes.DATA_SYNC, ServiceTypes.of(both, 36))
        assertEquals(android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC, ServiceTypes.DATA_SYNC)
        assertEquals(android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING, ServiceTypes.MEDIA_PROCESSING)
    }

    @Test
    fun `starts both, says yes with the first, and marks the notification as shared with the second`() {
        val ledger = WorkLedger<Job>(firstId = 100)
        val (begin, effects) = ledger.begin(card, both)
        assertEquals(listOf(Effect.Ask(Keeper.JOB, 101), Effect.Ask(Keeper.SERVICE, 102)), effects)
        assertEquals(
            listOf(show(service, begin.id, both, false), Effect.Hold(service), Effect.Answer(begin.id, begun = true)),
            ledger.launched(Keeper.SERVICE, 102, service).effects,
        )
        assertEquals(
            listOf(show(job, begin.id, both, true), show(service, begin.id, both, true), Effect.Hold(job)),
            ledger.launched(Keeper.JOB, 101, job).effects,
        )
        // From then on the service posts for both.
        assertEquals(
            listOf(Effect.Show(service, WorkLedger.Shown(begin.id, card, 500, both), isShared = true)),
            ledger.update(0.5, card, both),
        )
        assertEquals(listOf(Effect.Finish(job, keepsCard = false), Effect.Finish(service, keepsCard = false)), ledger.end())
        assertFalse(ledger.isRunning)
    }

    @Test
    fun `runs local work without a network, where the job beside it never starts`() {
        val ledger = WorkLedger<Job>()
        val (begin, effects) = ledger.begin(card, both)
        assertTrue(ledger.launched(Keeper.SERVICE, effects.ticket(Keeper.SERVICE), service).effects.contains(Effect.Answer(begin.id, true)))
        val ticket = effects.ticket(Keeper.JOB)
        assertEquals(listOf(Effect.Cancel(Keeper.JOB, ticket)), ledger.timedOut(Keeper.JOB, ticket))
        assertFalse(ledger.launched(Keeper.JOB, ticket, job).keep)
        assertTrue(ledger.isRunning)
        // Asking again tries the job once more, under a new ticket.
        val again = ledger.begin(card, both).second
        assertEquals(listOf(Keeper.JOB), again.asks().map { it.keeper })
        assertTrue(again.ticket(Keeper.JOB) > ticket)
    }

    @Test
    fun `goes on under the service when the job loses its network, without a word to JS`() {
        val ledger = WorkLedger<Job>()
        val task = started(ledger, both)
        assertEquals(
            listOf(Effect.Release(job, keepsCard = true), show(service, task.id, both, false)),
            ledger.expired(Keeper.JOB, task.jobTicket!!, StopReason.NETWORK),
        )
        assertTrue(ledger.isRunning(task.id))
    }

    @Test
    fun `hands over from the job to the service when the last transfer leaves`() {
        val ledger = WorkLedger<Job>()
        val task = started(ledger, both)
        assertEquals(listOf(Effect.Finish(job, keepsCard = true), show(service, task.id, cut, false)), ledger.update(0.0, card, cut))
        assertTrue(ledger.isRunning(task.id))
    }

    @Test
    fun `hands over from the service to the job when the last local work leaves`() {
        val ledger = WorkLedger<Job>()
        val task = started(ledger, both)
        assertEquals(listOf(Effect.Finish(service, keepsCard = true), show(job, task.id, upload, false)), ledger.update(0.0, card, upload))
        assertEquals(listOf(Effect.TellExpiring(task.id, StopReason.NETWORK)), ledger.expired(Keeper.JOB, task.jobTicket!!, StopReason.NETWORK))
    }

    @Test
    fun `keeps the job until the service it needs has started, and for good when that is refused`() {
        val ledger = WorkLedger<Job>()
        val task = started(ledger, upload)
        val moved = ledger.update(0.0, card, cut)
        val ticket = moved.ticket(Keeper.SERVICE)
        assertTrue(moved.none { it is Effect.Finish })
        // The app is in the background: no new service there.
        assertEquals(emptyList<Effect<Job>>(), ledger.refused(Keeper.SERVICE, ticket))
        assertTrue(ledger.isCurrent(job))
        assertTrue(ledger.isRunning(task.id))
        // The next time the climber asks it works, and only then the job goes.
        val again = ledger.begin(card, cut).second.ticket(Keeper.SERVICE)
        val effects = ledger.launched(Keeper.SERVICE, again, service).effects
        assertTrue(effects.contains(Effect.Finish(job, keepsCard = true)))
        assertEquals(show(service, task.id, cut, false), effects.last())
        assertFalse(ledger.isCurrent(job))
    }

    @Test
    fun `takes back a job that is no longer needed before it started`() {
        val ledger = WorkLedger<Job>()
        val effects = ledger.begin(card, both).second
        ledger.launched(Keeper.SERVICE, effects.ticket(Keeper.SERVICE), service)
        val ticket = effects.ticket(Keeper.JOB)
        assertTrue(ledger.update(0.0, card, cut).contains(Effect.Cancel(Keeper.JOB, ticket)))
        assertFalse(ledger.launched(Keeper.JOB, ticket, job).keep)
        assertTrue(ledger.isRunning)
    }

    @Test
    fun `lets JS save when the service's six hours are up, then ends it`() {
        val ledger = WorkLedger<Job>()
        val task = started(ledger, cut)
        assertEquals(listOf(Effect.TellExpiring(task.id, StopReason.SYSTEM)), ledger.expired(Keeper.SERVICE, task.serviceTicket!!, StopReason.SYSTEM))
        assertFalse(ledger.isRunning)
        // The system also destroys the service at the end: that is the same stop.
        assertEquals(emptyList<Effect<Job>>(), ledger.expired(Keeper.SERVICE, task.serviceTicket, StopReason.SYSTEM))
        assertEquals(
            listOf(Effect.Release(service, keepsCard = false), Effect.TellExpired(task.id, StopReason.SYSTEM)),
            ledger.flushed(task.id),
        )
    }

    @Test
    fun `goes on under the job when the service's six hours are up`() {
        val ledger = WorkLedger<Job>()
        val task = started(ledger, both)
        assertEquals(
            listOf(Effect.Release(service, keepsCard = true), show(job, task.id, both, false)),
            ledger.expired(Keeper.SERVICE, task.serviceTicket!!, StopReason.SYSTEM),
        )
        assertTrue(ledger.isRunning(task.id))
    }

    @Test
    fun `ends both when the climber stopped it`() {
        val ledger = WorkLedger<Job>()
        val task = started(ledger, both)
        assertEquals(listOf(Effect.TellExpiring(task.id, StopReason.USER)), ledger.expired(Keeper.JOB, task.jobTicket!!, StopReason.USER))
        assertFalse(ledger.isRunning)
        assertEquals(
            listOf(Effect.Release(job, keepsCard = false), Effect.Release(service, keepsCard = false), Effect.TellExpired(task.id, StopReason.USER)),
            ledger.flushed(task.id),
        )
    }

    @Test
    fun `says no when the app is not in front, and turns a late start away`() {
        val ledger = WorkLedger<Job>()
        val (begin, effects) = ledger.begin(card, cut)
        val ticket = effects.ticket(Keeper.SERVICE)
        assertEquals(listOf(Effect.Answer(begin.id, begun = false)), ledger.refused(Keeper.SERVICE, ticket))
        assertTrue(ledger.isIdle)
        assertFalse(ledger.launched(Keeper.SERVICE, ticket, service).keep)
        assertFalse(ledger.isHeld)
    }

    @Test
    fun `says no only once both were refused`() {
        val ledger = WorkLedger<Job>()
        val (begin, effects) = ledger.begin(card, both)
        assertEquals(emptyList<Effect<Job>>(), ledger.refused(Keeper.SERVICE, effects.ticket(Keeper.SERVICE)))
        assertEquals(listOf(Effect.Answer(begin.id, begun = false)), ledger.refused(Keeper.JOB, effects.ticket(Keeper.JOB)))
    }

    @Test
    fun `tells JS when the job is lost and the service asked for in its place is refused`() {
        val ledger = WorkLedger<Job>()
        val task = started(ledger, upload)
        val ticket = ledger.update(0.0, card, cut).ticket(Keeper.SERVICE)
        assertEquals(listOf(Effect.Release(job, keepsCard = false)), ledger.expired(Keeper.JOB, task.jobTicket!!, StopReason.NETWORK))
        assertEquals(listOf(Effect.TellExpiring(task.id, StopReason.SYSTEM)), ledger.refused(Keeper.SERVICE, ticket))
        assertEquals(listOf(Effect.TellExpired(task.id, StopReason.SYSTEM)), ledger.flushed(task.id))
    }

    @Test
    fun `runs local work where the job does not exist, below Android 14`() {
        val ledger = WorkLedger<Job>()
        val effects = ledger.begin(card, both).second
        // The phone refuses the job at once, before the service has started.
        assertEquals(emptyList<Effect<Job>>(), ledger.refused(Keeper.JOB, effects.ticket(Keeper.JOB)))
        assertTrue(ledger.launched(Keeper.SERVICE, effects.ticket(Keeper.SERVICE), service).keep)
        assertTrue(ledger.isRunning)
    }

    @Test
    fun `counts the bytes for each job from nothing`() {
        val ledger = WorkLedger<Job>()
        val task = started(ledger, both)
        assertEquals(listOf(Effect.Transfer(job, 1_000L, 200L)), ledger.transferred(1_000, 200))
        ledger.expired(Keeper.JOB, task.jobTicket!!, StopReason.NETWORK)
        assertEquals(emptyList<Effect<Job>>(), ledger.transferred(1_000, 300))
        val next = Job("next")
        ledger.launched(Keeper.JOB, ledger.begin(card, both).second.ticket(Keeper.JOB), next)
        assertEquals(listOf(Effect.Transfer(next, 1_000L, 300L)), ledger.transferred(1_000, 300))
    }

    @Test
    fun `leaves the notification of a new task alone when the last one lets go`() {
        val ledger = WorkLedger<Job>()
        val old = started(ledger, cut)
        ledger.expired(Keeper.SERVICE, old.serviceTicket!!, StopReason.SYSTEM)
        started(ledger, upload)
        assertEquals(Effect.Release(service, keepsCard = true), ledger.flushed(old.id).first())
    }
}
