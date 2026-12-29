package com.boardsesh.backgroundwork

/**
 * What keeps the app running, as plain data. Nothing here touches Android, so it is tested on the JVM. `Job` is the
 * running job or service in the app (`Running`) and a stand-in in the tests.
 *
 * There is one task at a time, with a number JavaScript knows it by. One or two keepers hold it: the transfer job and
 * the foreground service (`Keeper.wantedFor`). A keeper is asked for (`Ask`), the system starts it (`launched`), and
 * it ends because it is no longer needed, because the app says the work is done (`end`), or because the system stops
 * it (`expired`). Whoever asked for the task hears yes when the first keeper has started, and no when every one was
 * refused or not started in time.
 *
 * **Handing over.** What the work needs changes while it runs. A keeper that is newly needed is asked for, and one
 * that is no longer needed goes only once a needed one holds the task. So if the system refuses the new one, as it
 * does with the app in the background, the old one stays rather than leave the work with nothing. The task is over
 * only when its last keeper is: a job that loses its network says nothing to JavaScript while the service runs.
 *
 * After the last keeper is stopped JavaScript has a moment to save how far it got (`TellExpiring`); it hears that the
 * task is over once it says it has (`flushed`), or when that moment is up. A new one can be asked for at once.
 *
 * Every request to the system has a number too (a ticket, which is also the job's id), so cancelling an old one can
 * never touch the next. The numbers start at `firstId`, which the app takes from the clock, so a job the system starts
 * again in a later process is not mistaken for that process's own.
 */
internal class WorkLedger<Job : Any>(firstId: Int = 0) {
    /** What the notification shows, for the task with this number. */
    data class Shown(val id: Int, val card: WorkCard, val units: Int, val needs: Set<WorkNeed>)

    sealed interface Effect<out Job> {
        /** Ask the system for this keeper, under this ticket. */
        data class Ask(val keeper: Keeper, val ticket: Int) : Effect<Nothing>

        /**
         * Post or replace the notification. The system wants the job's within 10 seconds of `onStartJob`.
         * `isShared`: the other keeper shows the same one, so it must stay when this keeper ends.
         */
        data class Show<Job>(val job: Job, val shown: Shown, val isShared: Boolean) : Effect<Job>

        /** Keep JavaScript's timers going with the app in the background. */
        data class Hold<Job>(val job: Job) : Effect<Job>

        /** Tell the system this keeper is done, and let go of JavaScript's timers. The other's card can stay. */
        data class Finish<Job>(val job: Job, val keepsCard: Boolean) : Effect<Job>

        /** The system stopped this keeper already: only let go of what it held. */
        data class Release<Job>(val job: Job, val keepsCard: Boolean) : Effect<Job>

        /** Take back a request the system has not answered. */
        data class Cancel(val keeper: Keeper, val ticket: Int) : Effect<Nothing>

        /** Answer everyone waiting on this task: kept running or not. */
        data class Answer(val id: Int, val begun: Boolean) : Effect<Nothing>

        /**
         * Tell JavaScript that the system stopped this task, and call `flushed` when its moment is up. Time for a write
         * on the phone and nothing over the network, which may have gone with the job.
         */
        data class TellExpiring(val id: Int, val reason: StopReason) : Effect<Nothing>

        /** Tell JavaScript that this task no longer keeps the app running. */
        data class TellExpired(val id: Int, val reason: StopReason) : Effect<Nothing>

        /** Tell the system how many bytes the job sends in all (`UNKNOWN_BYTES` when nobody knows yet) and has sent. */
        data class Transfer<Job>(val job: Job, val total: Long, val sent: Long) : Effect<Job>
    }

    /** Which keepers hold the task, and which are asked for and have neither started nor been refused yet. */
    data class Keepers(val held: Set<Keeper>, val asked: Set<Keeper>)

    /** The task's number, and whether it runs already. One that doesn't is answered with `Answer`. */
    data class Begin(val id: Int, val isRunning: Boolean)

    /** Whether a keeper that started may go on, and what to do first. */
    data class Start<Job>(val keep: Boolean, val effects: List<Effect<Job>>)

    private data class Held<Job>(val ticket: Int, val job: Job)

    /** A task the system stopped, while JavaScript saves how far it got. */
    private data class Stopped<Job>(val jobs: List<Job>, val reason: StopReason)

    /** The task's number. Null while nothing is asked for and nothing runs. */
    private var task: Int? = null
    private var hasStarted = false
    private val asked = sortedMapOf<Keeper, Int>()
    private val held = sortedMapOf<Keeper, Held<Job>>()
    private val stopped = mutableMapOf<Int, Stopped<Job>>()
    private var lastTask = firstId
    private var lastTicket = firstId
    private var needs = setOf(WorkNeed.TRANSFER)
    private var progress = WorkProgress()
    private var card = WorkCard("", "")
    private var total = UNKNOWN_BYTES
    private var sent = 0L

    /** When a keeper that was missing was last asked for because the app came to the front. */
    private var lastFrontRetry: Long? = null

    /** Started by the system and not ended yet. */
    val isRunning: Boolean
        get() = task != null && hasStarted

    /** Nothing asked for and nothing running: a job the system still holds is a leftover. */
    val isIdle: Boolean
        get() = task == null

    /** A keeper runs, so its notification must outlive one that is turned away. */
    val isHeld: Boolean
        get() = held.isNotEmpty()

    /**
     * Whoever asked hears yes with the first keeper, and that need not be theirs. JavaScript reads this to tell each
     * piece of work whether its own keeper runs. Nothing holds a task that the system stopped.
     */
    val keepers: Keepers
        get() = Keepers(held.keys.toSet(), asked.keys.toSet())

    /** What the notification shows now, or showed last. */
    val shown: Shown
        get() = Shown(task ?: lastTask, card, progress.completed, needs)

    /** The number is the running task's. A tap on a notification can come after its task ended. */
    fun isRunning(id: Int): Boolean = isRunning && task == id

    /** `job` holds the task now. One that ended may still have a notification on its way. */
    fun isCurrent(job: Job): Boolean = held.values.any { it.job === job }

    fun begin(card: WorkCard, needs: Set<WorkNeed>): Pair<Begin, List<Effect<Job>>> {
        val now = task
        if (now != null) {
            // Also a second try for a keeper that is needed and was refused or lost before.
            return Begin(now, hasStarted) to changed(setCard(card), needs, isRetry = true)
        }
        lastTask += 1
        task = lastTask
        hasStarted = false
        progress = WorkProgress()
        forgetBytes()
        this.card = card
        this.needs = needs
        return Begin(lastTask, false) to ask()
    }

    /** A second try for every keeper that is needed and was refused or lost, because the climber asked again. */
    fun retry(): List<Effect<Job>> = if (task == null) emptyList() else dropUnneeded() + ask()

    /**
     * The app is in front again, where the system allows a start that it refused before. At most one try in
     * `FRONT_RETRY_GAP_MS`, so going in and out of the app without a network doesn't ask for a job each time.
     */
    fun cameToFront(now: Long): List<Effect<Job>> {
        if (!isRunning || Keeper.wantedFor(needs).all { it in held || it in asked }) return emptyList()
        if (lastFrontRetry?.let { now - it < FRONT_RETRY_GAP_MS } == true) return emptyList()
        lastFrontRetry = now
        return retry()
    }

    /** The system would not start this keeper: the app is not in front, or the phone does not allow such work. */
    fun refused(keeper: Keeper, ticket: Int): List<Effect<Job>> {
        if (asked[keeper] != ticket) return emptyList()
        asked.remove(keeper)
        return ifNothingLeft(StopReason.SYSTEM)
    }

    /** The system did not start it in time, as a job without a network. It must not start later in the background. */
    fun timedOut(keeper: Keeper, ticket: Int): List<Effect<Job>> {
        if (asked[keeper] != ticket) return emptyList()
        return listOf(Effect.Cancel(keeper, ticket)) + refused(keeper, ticket)
    }

    fun launched(keeper: Keeper, ticket: Int, job: Job): Start<Job> {
        val now = task
        if (now == null || asked[keeper] != ticket) {
            // Ended, given up on, a second start, or one from another process: done at once.
            return Start(keep = false, effects = emptyList())
        }
        asked.remove(keeper)
        held[keeper] = Held(ticket, job)
        // The system counts bytes for each job on its own, so a new one has to be told again.
        if (keeper == Keeper.JOB) forgetBytes()
        val isFirst = !hasStarted
        hasStarted = true
        // The notification first: the system wants the job's within 10 seconds of the start.
        val effects = showAll() + Effect.Hold(job) +
            (if (isFirst) listOf(Effect.Answer(now, begun = true)) else emptyList()) +
            dropUnneeded()
        return Start(keep = true, effects = effects)
    }

    fun update(fraction: Double, card: WorkCard, needs: Set<WorkNeed>): List<Effect<Job>> {
        if (task == null) return emptyList()
        val isReplaced = setCard(card)
        val isFurther = progress.advance(fraction) != null
        return changed(isReplaced || isFurther, needs, isRetry = false)
    }

    /**
     * The bytes the work sends in all and has sent, while a job runs. Sent never goes down: the system counts it for
     * the job's whole life. A total below what is sent, or below 0, is not known.
     */
    fun transferred(total: Long, sent: Long): List<Effect<Job>> {
        val job = held[Keeper.JOB]?.job ?: return emptyList()
        val nowSent = maxOf(this.sent, sent)
        val nowTotal = if (total >= nowSent) total else UNKNOWN_BYTES
        if (nowSent == this.sent && nowTotal == this.total) return emptyList()
        this.sent = nowSent
        this.total = nowTotal
        return listOf(Effect.Transfer(job, nowTotal, nowSent))
    }

    /**
     * Done. Android has no word for how it went: the notification goes either way. With nothing running it is the end
     * of a task the system just stopped: JavaScript finished within its moment and waits for nothing more.
     */
    fun end(): List<Effect<Job>> {
        val now = task
        if (now == null) {
            return stopped.values.flatMap { (jobs) -> jobs.map { Effect.Release(it, keepsCard = false) } }.also { stopped.clear() }
        }
        val answer = if (hasStarted) emptyList() else listOf(Effect.Answer(now, begun = false))
        val finished = held.values.map { Effect.Finish(it.job, keepsCard = false) }
        held.clear()
        task = null
        return finished + cancelAsked() + answer
    }

    /** The system stopped a keeper. Not called when the climber taps Stop in the task manager: that ends the app. */
    fun expired(keeper: Keeper, ticket: Int, reason: StopReason): List<Effect<Job>> {
        val lost = held[keeper]?.takeIf { it.ticket == ticket } ?: return emptyList()
        held.remove(keeper)
        if (reason == StopReason.USER) {
            // The climber stopped it: then nothing else of ours goes on with it either.
            val jobs = listOf(lost.job) + held.values.map { it.job }
            held.clear()
            return cancelAsked() + stop(jobs, reason)
        }
        if (held.isEmpty() && asked.isEmpty()) return stop(listOf(lost.job), reason)
        return listOf(Effect.Release(lost.job, keepsCard = isHeld)) + showAll()
    }

    /** JavaScript has saved how far it got, or its moment is up. Whichever comes second does nothing. */
    fun flushed(id: Int): List<Effect<Job>> {
        val (jobs, reason) = stopped.remove(id) ?: return emptyList()
        // A new task may run by now, under the same notification.
        return jobs.map { Effect.Release(it, keepsCard = isHeld) } + Effect.TellExpired(id, reason)
    }

    private fun changed(isShownAnew: Boolean, needs: Set<WorkNeed>, isRetry: Boolean): List<Effect<Job>> {
        val isOther = needs != this.needs
        this.needs = needs
        val moved = if (isOther || isRetry) retry() else emptyList()
        // New needs show too: the service may have to name another kind.
        val shows = (isShownAnew || isOther) && moved.none { it is Effect.Show }
        return if (shows) showOnce() + moved else moved
    }

    private fun ask(): List<Effect<Job>> =
        Keeper.wantedFor(needs)
            .filter { it !in asked && it !in held }
            .map { keeper ->
                lastTicket += 1
                asked[keeper] = lastTicket
                Effect.Ask(keeper, lastTicket)
            }

    /** Lets a keeper go that nothing needs any more, but never before one that is needed holds the task. */
    private fun dropUnneeded(): List<Effect<Job>> {
        val wanted = Keeper.wantedFor(needs)
        if (held.keys.none { it in wanted }) return emptyList()
        val cancelled = asked.filterKeys { it !in wanted }.map { (keeper, ticket) -> Effect.Cancel(keeper, ticket) }
        cancelled.forEach { asked.remove(it.keeper) }
        val dropped = held.filterKeys { it !in wanted }
        dropped.keys.forEach(held::remove)
        if (dropped.isEmpty()) return cancelled
        return cancelled + dropped.values.map { Effect.Finish(it.job, keepsCard = true) } + showAll()
    }

    private fun ifNothingLeft(reason: StopReason): List<Effect<Job>> {
        val now = task
        if (now == null || held.isNotEmpty() || asked.isNotEmpty()) return emptyList()
        if (hasStarted) return stop(emptyList(), reason)
        task = null
        return listOf(Effect.Answer(now, begun = false))
    }

    private fun stop(jobs: List<Job>, reason: StopReason): List<Effect<Job>> {
        val now = task ?: return emptyList()
        task = null
        stopped[now] = Stopped(jobs, reason)
        return listOf(Effect.TellExpiring(now, reason))
    }

    private fun cancelAsked(): List<Effect<Job>> =
        asked.map { (keeper, ticket) -> Effect.Cancel(keeper, ticket) }.also { asked.clear() }

    private fun forgetBytes() {
        total = UNKNOWN_BYTES
        sent = 0L
    }

    /** True when anything on the card changed. */
    private fun setCard(card: WorkCard): Boolean {
        if (card == this.card) return false
        this.card = card
        return true
    }

    /** For each keeper: who shares the notification with whom has changed. */
    private fun showAll(): List<Effect<Job>> = held.values.map { Effect.Show(it.job, shown, isShared = held.size > 1) }

    /** The notification is one: a new line or bar is posted by the service, or by the job when it is alone. */
    private fun showOnce(): List<Effect<Job>> {
        val job = (held[Keeper.SERVICE] ?: held[Keeper.JOB])?.job ?: return emptyList()
        return listOf(Effect.Show(job, shown, isShared = held.size > 1))
    }

    companion object {
        /** `JobInfo.NETWORK_BYTES_UNKNOWN`, kept here so the ledger needs no Android. */
        const val UNKNOWN_BYTES = -1L

        /** Twice the time a start gets (`WorkHub.START_TIMEOUT_MS`), so one try is over before the next. */
        const val FRONT_RETRY_GAP_MS = 10_000L
    }
}
