package com.boardsesh.backgroundwork.upload

/** The system's jobs. They outlive the app's process. A running one is known by its number. */
internal class FakeJobs : JobSystem<Int> {
    class Asked(val isUserInitiated: Boolean, val startsIn: Long)

    var isOnScreen = true
    var takesJobs = true
    /** Android 14 or later. */
    var knowsUserInitiated = true
    val waiting = linkedMapOf<Int, Asked>()
    val running = mutableSetOf<Int>()
    val finished = mutableListOf<Pair<Int, Boolean>>()
    val isEmpty get() = waiting.isEmpty() && running.isEmpty()
    private val asked = mutableMapOf<Int, Asked>()

    /** The system lets one go. Says whether it is a user-initiated one. */
    fun run(id: Int): Boolean {
        val job = waiting.remove(id) ?: error("$id is not scheduled")
        running += id
        return job.isUserInitiated
    }

    fun again(id: Int) {
        waiting[id] = asked.getValue(id)
    }

    override fun isAwake() = isOnScreen
    override fun takesUserInitiated() = knowsUserInitiated && isOnScreen

    override fun schedule(id: Int, network: UploadNetwork, isUserInitiated: Boolean, startsIn: Long): Boolean {
        check(id !in running) { "The system would stop $id, which runs" }
        if (!takesJobs) return false
        val job = Asked(isUserInitiated, startsIn)
        asked[id] = job
        waiting[id] = job
        return true
    }

    override fun cancel(id: Int) {
        waiting -= id
        running -= id
    }

    override fun finish(job: Int, runAgain: Boolean) {
        finished += job to runAgain
        running -= job
        if (runAgain) again(job)
    }
}
