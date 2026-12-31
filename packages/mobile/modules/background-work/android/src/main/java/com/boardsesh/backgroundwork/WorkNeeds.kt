package com.boardsesh.backgroundwork

/** What a piece of work needs to go on with the app in the background, in the words JavaScript has (`WorkNeed`). */
internal enum class WorkNeed(val word: String) {
    /** It sends or fetches something: a user-initiated data transfer job, which only runs with a network. */
    TRANSFER("transfer"),

    /** Local file processing, such as copying picked videos into the archive. */
    DATA("data"),
    ;

    companion object {
        /** Work that doesn't say is a transfer, as all work was before there was a choice. */
        fun of(words: List<String>): Set<WorkNeed> =
            entries.filter { it.word in words }.toSet().ifEmpty { setOf(TRANSFER) }
    }
}

/**
 * The two things on Android that keep the app running. Both can run at once, and they share one notification. `mode` is
 * JavaScript's word for the work each is there for (`WorkMode`).
 */
internal enum class Keeper(val mode: String) {
    /** `WorkJobService`: Android 14 and later, and only with a network. */
    JOB("transfer"),

    /** `WorkForegroundService`: every Android version, with or without a network, for six hours in the background. */
    SERVICE("local"),
    ;

    companion object {
        /**
         * The service while anything on the card works on the phone itself, and the job while anything on it
         * transfers. So a lost network ends the job and not the import beside it, and an upload on its own runs
         * under the job as before.
         */
        fun wantedFor(needs: Set<WorkNeed>): Set<Keeper> = buildSet {
            if (WorkNeed.TRANSFER in needs) add(JOB)
            if (WorkNeed.DATA in needs) add(SERVICE)
        }
    }
}
