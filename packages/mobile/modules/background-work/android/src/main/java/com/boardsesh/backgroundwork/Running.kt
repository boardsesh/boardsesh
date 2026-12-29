package com.boardsesh.backgroundwork

import android.app.job.JobParameters
import android.app.job.JobService

/** A keeper that the system started, with what it needs to show the notification and to end. */
internal sealed class Running {
    /** What keeps JavaScript's timers going while it runs. Main thread only. */
    var timers: JsTimers.Held? = null
}

internal class RunningJob(val service: JobService, val params: JobParameters) : Running()

internal class RunningService(
    val service: WorkForegroundService,
    val startId: Int,
    val ticket: Int,
    val watch: ServiceWatch,
    types: Int,
) : Running() {
    /** The kinds the system knows it by now (`ServiceTypes`). */
    @Volatile var types: Int = types
}
