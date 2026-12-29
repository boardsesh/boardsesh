package com.boardsesh.backgroundwork

/** What a piece of work needs to go on with the app in the background, in the words JavaScript has (`WorkNeed`). */
internal enum class WorkNeed(val word: String) {
    /** It sends or fetches something: a user-initiated data transfer job, which only runs with a network. */
    TRANSFER("transfer"),

    /** It works on photos or videos on the phone. */
    MEDIA("media"),

    /** It works on other data on the phone, such as unpacking a catalogue. */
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
         * transfers. So a lost network ends the job and not the video cut beside it, and an upload on its own runs
         * under the job as before.
         */
        fun wantedFor(needs: Set<WorkNeed>): Set<Keeper> = buildSet {
            if (WorkNeed.TRANSFER in needs) add(JOB)
            if (WorkNeed.MEDIA in needs || WorkNeed.DATA in needs) add(SERVICE)
        }
    }
}

/** The kinds of foreground service that Android knows for this work (`ServiceInfo.FOREGROUND_SERVICE_TYPE_*`). */
internal object ServiceTypes {
    const val DATA_SYNC = 1
    const val MEDIA_PROCESSING = 1 shl 13

    /**
     * Android has a kind of its own for work on photos and videos since 15 (API 35). Before that, and for everything
     * else, it is `dataSync`, which covers "local file processing" and uploads. On 15 and later `dataSync` is always
     * named: a transfer or other work can join a cut later, with the app in the background, where a kind can't be
     * added any more. The price is that a cut on its own uses up the six hours of `dataSync` as well as its own.
     * Before Android 10 (API 29) services have no kinds.
     */
    fun of(needs: Set<WorkNeed>, sdk: Int): Int = when {
        sdk < 29 -> 0
        sdk < 35 -> DATA_SYNC
        WorkNeed.MEDIA in needs -> MEDIA_PROCESSING or DATA_SYNC
        else -> DATA_SYNC
    }
}
