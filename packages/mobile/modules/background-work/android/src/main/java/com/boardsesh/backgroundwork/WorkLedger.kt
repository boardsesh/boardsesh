package com.boardsesh.backgroundwork

/**
 * How far the work is, for the notification. It never goes back, whatever the app says: a bar that slips looks
 * broken.
 */
internal class WorkProgress {
    var completed = 0
        private set

    /** The units for `fraction` when that is a step forward, else null. */
    fun advance(fraction: Double): Int? {
        if (!fraction.isFinite()) return null
        val units = (fraction.coerceIn(0.0, 1.0) * TOTAL).toInt()
        if (units <= completed) return null
        completed = units
        return units
    }

    companion object {
        const val TOTAL = 1000
    }
}

/**
 * The one job that keeps the app running, as plain data. Nothing here touches Android, so it is tested on the JVM.
 * `Job` is the running job in the app and a stand-in in the tests.
 *
 * A job is asked for (`begin`), the app schedules it, and the system starts it (`launched`, from `onStartJob`). It
 * ends in one of two ways: the app says it is done (`end`), or the system stops it (`expired`, from `onStopJob`).
 * After a stop JavaScript has a moment to save how far it got (`TellExpiring`); it hears that the job is over once it
 * says it has (`flushed`), or when that moment is up. The job itself is over at once, and a new one can be asked for.
 * Whoever asked hears yes only once the job has started, and no when it was refused, ended or not started in time
 * (`timedOut`). A job that starts after that, or that nobody here asked for, is turned down in `onStartJob`.
 *
 * Every job has a number of its own, which is also its job id, so cancelling an old one can never touch the next.
 * The numbers start at `firstId`, which the app takes from the clock, so a job the system starts again in a later
 * process is not mistaken for that process's own.
 */
internal class WorkLedger<Job : Any>(firstId: Int = 0) {
    sealed interface Effect<out Job> {
        /** Post or replace the job's notification. Called in `onStartJob`, the system wants it within 10 seconds. */
        data class Show<Job>(val job: Job, val card: WorkCard, val units: Int) : Effect<Job>

        /** Keep JavaScript's timers going with the app in the background. */
        data class Hold<Job>(val job: Job) : Effect<Job>

        /** Tell the system the job is done, and let JavaScript's timers stop with the app in the background. */
        data class Finish<Job>(val job: Job) : Effect<Job>

        /** The system stopped the job already: only let JavaScript's timers stop. */
        data class Release<Job>(val job: Job) : Effect<Job>

        /** Take back a job that was scheduled and has not started. */
        data class Cancel(val id: Int) : Effect<Nothing>

        /** Answer everyone waiting on this job: kept running or not. */
        data class Answer(val id: Int, val begun: Boolean) : Effect<Nothing>

        /**
         * Tell JavaScript that the system stopped this job, and call `flushed` when its moment is up. Time for a write
         * on the phone and nothing over the network, which went with the job.
         */
        data class TellExpiring(val id: Int, val reason: StopReason) : Effect<Nothing>

        /** Tell JavaScript that this job no longer keeps the app running. */
        data class TellExpired(val id: Int, val reason: StopReason) : Effect<Nothing>

        /** Tell the system how many bytes the job sends in all (`UNKNOWN_BYTES` when nobody knows yet) and has sent. */
        data class Transfer<Job>(val job: Job, val total: Long, val sent: Long) : Effect<Job>
    }

    sealed interface Begin {
        /** Schedule a job under this number, and wait for it to start. */
        data class Schedule(val id: Int) : Begin

        /** One is scheduled already: wait for the same start. It has the new words. */
        data class Wait(val id: Int) : Begin

        /** One runs already: yes at once. It has the new words. */
        data class Running(val id: Int) : Begin
    }

    /** What `onStartJob` answers, and what it does first. */
    data class Start<Job>(val keep: Boolean, val effects: List<Effect<Job>>)

    private sealed interface Phase<out Job> {
        data object Idle : Phase<Nothing>

        data class Scheduled(val id: Int) : Phase<Nothing>

        data class Running<Job>(val id: Int, val job: Job) : Phase<Job>
    }

    /** A job the system stopped, while JavaScript saves how far it got. */
    private data class Stopped<Job>(val job: Job, val reason: StopReason)

    private var phase: Phase<Job> = Phase.Idle
    private val stopped = mutableMapOf<Int, Stopped<Job>>()
    private var lastId = firstId
    private var progress = WorkProgress()
    private var card = WorkCard("", "")
    private var total = UNKNOWN_BYTES
    private var sent = 0L

    /** Started by the system and not ended yet. */
    val isRunning: Boolean
        get() = phase is Phase.Running

    /** Nothing asked for and nothing running: a job the system still holds is a leftover. */
    val isIdle: Boolean
        get() = phase == Phase.Idle

    /** The number is the running job's. A tap on a notification can come after its job ended. */
    fun isRunning(id: Int): Boolean = (phase as? Phase.Running<Job>)?.id == id

    /** `job` is the one that runs now. One that ended may still have a notification on its way. */
    fun isCurrent(job: Job): Boolean = (phase as? Phase.Running<Job>)?.job === job

    fun begin(card: WorkCard): Pair<Begin, List<Effect<Job>>> =
        when (val now = phase) {
            Phase.Idle -> {
                lastId += 1
                phase = Phase.Scheduled(lastId)
                progress = WorkProgress()
                total = UNKNOWN_BYTES
                sent = 0L
                this.card = card
                Begin.Schedule(lastId) to emptyList()
            }
            is Phase.Scheduled -> Begin.Wait(now.id) to replaced(card)
            is Phase.Running -> Begin.Running(now.id) to replaced(card)
        }

    /** The system would not take the job: the app is not in front, or it may not run such jobs. */
    fun refused(id: Int): List<Effect<Job>> {
        if (phase != Phase.Scheduled(id)) return emptyList()
        phase = Phase.Idle
        return listOf(Effect.Answer(id, begun = false))
    }

    /** The system did not start the job in time, as without a network. It must not start later in the background. */
    fun timedOut(id: Int): List<Effect<Job>> {
        if (phase != Phase.Scheduled(id)) return emptyList()
        phase = Phase.Idle
        return listOf(Effect.Cancel(id), Effect.Answer(id, begun = false))
    }

    fun launched(id: Int, job: Job): Start<Job> {
        if (phase != Phase.Scheduled(id)) {
            // Ended, given up on, a second start, or one from another process: done at once, without a notification.
            return Start(keep = false, effects = emptyList())
        }
        phase = Phase.Running(id, job)
        // The notification first: the system wants it within 10 seconds of the start.
        val effects = listOf(
            Effect.Show(job, card, progress.completed),
            Effect.Hold(job),
            Effect.Answer(id, begun = true),
        )
        return Start(keep = true, effects = effects)
    }

    fun update(fraction: Double, card: WorkCard): List<Effect<Job>> {
        if (phase == Phase.Idle) return emptyList()
        val isReplaced = setCard(card)
        val isFurther = progress.advance(fraction) != null
        return if (isReplaced || isFurther) shown() else emptyList()
    }

    /**
     * The bytes the job sends in all and has sent, while it runs. Sent never goes down: the system counts it for the
     * job's whole life. A total below what is sent, or below 0, is not known.
     */
    fun transferred(total: Long, sent: Long): List<Effect<Job>> {
        val now = phase as? Phase.Running<Job> ?: return emptyList()
        val nowSent = maxOf(this.sent, sent)
        val nowTotal = if (total >= nowSent) total else UNKNOWN_BYTES
        if (nowSent == this.sent && nowTotal == this.total) return emptyList()
        this.sent = nowSent
        this.total = nowTotal
        return listOf(Effect.Transfer(now.job, nowTotal, nowSent))
    }

    /**
     * Done. Android has no word for how it went: the notification goes either way. With nothing running it is the end
     * of a job the system just stopped: JavaScript finished within its moment and waits for nothing more.
     */
    fun end(): List<Effect<Job>> =
        when (val now = phase) {
            Phase.Idle -> stopped.values.map { Effect.Release(it.job) }.also { stopped.clear() }
            is Phase.Scheduled -> {
                phase = Phase.Idle
                listOf(Effect.Cancel(now.id), Effect.Answer(now.id, begun = false))
            }
            is Phase.Running -> {
                phase = Phase.Idle
                listOf(Effect.Finish(now.job))
            }
        }

    /** The system stopped the job (`onStopJob`). Not called when the climber taps Stop in the task manager. */
    fun expired(id: Int, reason: StopReason): List<Effect<Job>> {
        val now = phase
        if (now !is Phase.Running || now.id != id) return emptyList()
        phase = Phase.Idle
        stopped[id] = Stopped(now.job, reason)
        return listOf(Effect.TellExpiring(id, reason))
    }

    /** JavaScript has saved how far it got, or its moment is up. Whichever comes second does nothing. */
    fun flushed(id: Int): List<Effect<Job>> {
        val (job, reason) = stopped.remove(id) ?: return emptyList()
        return listOf(Effect.Release(job), Effect.TellExpired(id, reason))
    }

    private fun replaced(card: WorkCard): List<Effect<Job>> = if (setCard(card)) shown() else emptyList()

    /** True when anything on the card changed. */
    private fun setCard(card: WorkCard): Boolean {
        if (card == this.card) return false
        this.card = card
        return true
    }

    private fun shown(): List<Effect<Job>> {
        val now = phase as? Phase.Running<Job> ?: return emptyList()
        return listOf(Effect.Show(now.job, card, progress.completed))
    }

    companion object {
        /** `JobInfo.NETWORK_BYTES_UNKNOWN`, kept here so the ledger needs no Android. */
        const val UNKNOWN_BYTES = -1L
    }
}
