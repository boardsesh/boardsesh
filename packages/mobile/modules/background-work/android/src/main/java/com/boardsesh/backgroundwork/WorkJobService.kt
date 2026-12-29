package com.boardsesh.backgroundwork

import android.app.job.JobParameters
import android.app.job.JobService
import android.os.Build

/**
 * The user-initiated data transfer job that keeps the app running for work the climber started. It does no work of its
 * own: that runs in JavaScript as it does on screen, and this only keeps the process, its network and JavaScript's
 * timers going (`WorkHub`, `JsTimers`). Declared in the manifest by `plugins/with-background-work.js`.
 *
 * Both callbacks run on the main thread and return at once, as `JobService` requires.
 */
class WorkJobService : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        // Only ever scheduled on Android 14 and later. Anything else is done at once.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return false
        return WorkHub.onStart(this, params)
    }

    /**
     * The system stopped it: a lost network, too long a run, heat, or a cancel of ours. False, so the system does not
     * start it again later in the background; the app asks again once the climber is back. A Stop in the task manager
     * kills the process instead and never comes here.
     */
    override fun onStopJob(params: JobParameters): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) WorkHub.onStop(this, params)
        return false
    }
}
