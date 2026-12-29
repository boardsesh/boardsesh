package com.boardsesh.backgroundwork.upload

/** The system's job scheduler, as far as uploads need it. `Job` is a job that runs. */
internal interface JobSystem<Job> {
    /** The app is on screen, or something else keeps it running. Then it may send without a job of its own. */
    fun isAwake(): Boolean

    /** It would take a user-initiated job now: Android 14 or later, with the app on screen. */
    fun takesUserInitiated(): Boolean

    /** False when the system said no. A job with this number that isn't running yet is replaced. */
    fun schedule(id: Int, network: UploadNetwork, isUserInitiated: Boolean, startsIn: Long): Boolean
    fun cancel(id: Int)
    fun finish(job: Job, runAgain: Boolean)
}

/**
 * Which jobs there are for the uploads, one per kind of network at most. It decides when to ask for one, when one ends,
 * and so whether an upload goes on without the app. Nothing here knows Android: `PartUploader` is the `JobSystem`.
 *
 * Each network has two numbers. A fresh job gets the other one while the old one is still ending, because the system
 * takes a job with the same number for the same job, and stops it.
 */
internal class UploadJobs<Job>(private val system: JobSystem<Job>) {
    private sealed interface State<out Job> {
        data class Scheduled(val id: Int) : State<Nothing>
        data class Running<Job>(val id: Int, val job: Job, val isUserInitiated: Boolean) : State<Job>

        /** The climber pressed Stop. No new job before they are back in the app. */
        data object Stopped : State<Nothing>
    }

    /** Nothing at all for a network without a job. */
    private val states = mutableMapOf<UploadNetwork, State<Job>>()
    private val lastId = mutableMapOf<UploadNetwork, Int>()
    /** Networks without any job, also none from an earlier run of the app. */
    private val cleared = mutableSetOf<UploadNetwork>()

    @Synchronized
    fun running(network: UploadNetwork): Job? = (states[network] as? State.Running<Job>)?.job

    @get:Synchronized
    val runningNetworks: List<UploadNetwork> get() = states.filterValues { it is State.Running }.keys.toList()

    /** A job for Wi-Fi is good for an upload that may use any network too. */
    fun maySend(network: UploadNetwork): Boolean = running(network) != null ||
        (network == UploadNetwork.ANY && running(UploadNetwork.UNMETERED) != null) || system.isAwake()

    /** The system has a job for this network, so the rest goes on without the app. */
    @Synchronized
    fun isCovered(network: UploadNetwork): Boolean = states[network].let { it is State.Scheduled || it is State.Running }

    /** False for a number that is none of ours. */
    @Synchronized
    fun started(id: Int, job: Job, isUserInitiated: Boolean): Boolean {
        val network = networkOf(id) ?: return false
        (states[network] as? State.Running<Job>)?.let { system.finish(it.job, runAgain = false) }
        states[network] = State.Running(id, job, isUserInitiated)
        lastId[network] = id
        cleared -= network
        return true
    }

    /** The system stopped a job. True when it has to run it again: a job is only there while something is left. */
    @Synchronized
    fun stopped(id: Int, isByClimber: Boolean): Boolean {
        val network = networkOf(id) ?: return false
        // One that was finished already.
        if ((states[network] as? State.Running<Job>)?.id != id) return false
        states[network] = if (isByClimber) State.Stopped else State.Scheduled(id)
        return !isByClimber
    }

    /** With the app on screen a new job can be a user-initiated one, whatever became of the last. */
    @Synchronized
    fun climberIsBack() {
        states.values.removeAll { it !is State.Running }
    }

    /** What is left for this network: nothing (null), or the time until the next go. */
    @Synchronized
    fun plan(network: UploadNetwork, nextGoIn: Long?) {
        val state = states[network]
        when {
            nextGoIn == null -> clear(network)
            state is State.Running<Job> -> if (nextGoIn > LONGEST_WAIT_MS) pause(network, state, nextGoIn)
            // Without a job and off screen, one that waits is left alone: a new one could only be worse.
            state == null && maySend(network) -> schedule(network, lastId[network] ?: idsOf(network).first(), nextGoIn)
        }
    }

    private fun clear(network: UploadNetwork) {
        (states.remove(network) as? State.Running<Job>)?.let { system.finish(it.job, runAgain = false) }
        if (cleared.add(network)) idsOf(network).forEach(system::cancel)
    }

    /**
     * A job doesn't sit out a long pause. The system starts a user-initiated one again after a wait of its own, and takes
     * no other wish. An ordinary one would wait longer after every pause, on top of ours: a fresh job at the right time
     * starts from nothing.
     */
    private fun pause(network: UploadNetwork, running: State.Running<Job>, nextGoIn: Long) {
        system.finish(running.job, runAgain = running.isUserInitiated)
        if (running.isUserInitiated) {
            states[network] = State.Scheduled(running.id)
        } else {
            states.remove(network)
            schedule(network, idsOf(network).first { it != running.id }, nextGoIn)
        }
    }

    private fun schedule(network: UploadNetwork, id: Int, nextGoIn: Long) {
        val startsIn = if (nextGoIn > LONGEST_WAIT_MS) nextGoIn else 0
        val isTaken = (system.takesUserInitiated() && system.schedule(id, network, isUserInitiated = true, startsIn = 0)) ||
            system.schedule(id, network, isUserInitiated = false, startsIn = startsIn)
        if (!isTaken) return
        states[network] = State.Scheduled(id)
        lastId[network] = id
        // From an earlier run of the app, or one that is ending.
        idsOf(network).filter { it != id }.forEach(system::cancel)
        cleared -= network
    }

    companion object {
        /** Before Android 14 the numbers have to be ours alone in the whole app. */
        private const val FIRST_JOB_ID = 945_500
        private const val IDS_EACH = 2
        /** A job waits this long for the next go at most. */
        const val LONGEST_WAIT_MS = 60_000L

        fun idsOf(network: UploadNetwork): List<Int> = List(IDS_EACH) { FIRST_JOB_ID + network.ordinal * IDS_EACH + it }
        fun networkOf(id: Int): UploadNetwork? = UploadNetwork.entries.firstOrNull { id in idsOf(it) }
    }
}
