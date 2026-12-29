package com.boardsesh.backgroundwork

/**
 * How long the foreground service may go on. Android 15 and later stop it after six hours in the background; before
 * that nothing does, so work that hangs without a word would hold the service and the processor until the battery is
 * empty. This is a limit of our own, the same on every version. No Android and no clock here, so it is tested on the
 * JVM: `WorkHub` gives the time and looks again when `left` is up.
 */
internal class ServiceWatch(private val startedAt: Long) {
    @Volatile private var heardAt = startedAt

    /** The app said how far the work is, whether or not that changed. */
    fun heard(now: Long) {
        heardAt = now
    }

    /** Until the service has to stop if nothing more is heard. 0 when it has to stop now. */
    fun left(now: Long): Long = minOf(heardAt + STALL_MS - now, startedAt + LONGEST_MS - now).coerceAtLeast(0)

    companion object {
        /**
         * No `update` for this long: the work hangs, or ended without saying so. Far above the minute after which the
         * card in the app says that work is not moving, because a stop here ends the work of a climber who is away.
         * Unmeasured: the longest step without an update in real work.
         */
        const val STALL_MS = 10 * 60 * 1_000L

        /** What Android 15 allows with the app in the background. Counted from the start, in front or not. */
        const val LONGEST_MS = 6 * 60 * 60 * 1_000L
    }
}
