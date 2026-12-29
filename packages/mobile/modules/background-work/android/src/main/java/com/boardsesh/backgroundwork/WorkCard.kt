package com.boardsesh.backgroundwork

import android.app.job.JobParameters
import android.os.Build
import androidx.annotation.RequiresApi

/** The one button a card can have. Tapping it only tells JavaScript, which decides what it means. */
internal enum class ActionKind(val word: String) {
    PAUSE("pause"),
    STOP("stop"),
    ;

    companion object {
        fun of(word: String?): ActionKind? = entries.firstOrNull { it.word == word }
    }
}

/** The button and what it says, in the climber's language. */
internal data class WorkAction(val kind: ActionKind, val label: String)

/** What the notification says and does. A new one replaces the old one whole. */
internal data class WorkCard(
    val title: String,
    val subtitle: String,
    /** Opened by a tap on the notification. Null opens the app where it was. */
    val tapUrl: String? = null,
    val action: WorkAction? = null,
)

/** Why the app is no longer kept running, in the words JavaScript has for it (`ExpiredReason`). */
internal enum class StopReason(val word: String) {
    SYSTEM("system"),
    HEAT("heat"),
    NETWORK("network"),
    USER("user"),
    ;

    companion object {
        /**
         * `isHot`: the phone is at the level where JobScheduler stops jobs for heat (severe). Android says "device
         * state" for heat, battery saver and low memory alike, so the heat has to be asked for beside it. Everything
         * without a word of its own (a run that took too long, a quota, a restriction) is the system's doing.
         */
        @RequiresApi(Build.VERSION_CODES.S)
        fun of(jobStopReason: Int, isHot: Boolean): StopReason = when (jobStopReason) {
            JobParameters.STOP_REASON_CONSTRAINT_CONNECTIVITY -> NETWORK
            JobParameters.STOP_REASON_USER -> USER
            JobParameters.STOP_REASON_DEVICE_STATE -> if (isHot) HEAT else SYSTEM
            else -> SYSTEM
        }
    }
}
