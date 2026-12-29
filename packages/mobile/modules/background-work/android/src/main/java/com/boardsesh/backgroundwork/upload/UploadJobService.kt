package com.boardsesh.backgroundwork.upload

import android.app.job.JobParameters
import android.app.job.JobService
import android.os.Build

/**
 * Keeps the process and its network while parts go out with nobody in the app. It starts the app's process when there
 * is none, without JavaScript. Declared in the manifest by `plugins/with-background-work.js`.
 */
class UploadJobService : JobService() {
    override fun onStartJob(params: JobParameters): Boolean = PartUploader.of(this).onStart(this, params)

    /**
     * True asks the system to run it again when it can: a lost network, too long a run, or heat. A Stop in the task
     * manager kills the process instead and never comes here, and the system then doesn't start it again by itself.
     */
    override fun onStopJob(params: JobParameters): Boolean {
        val isByClimber =
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && params.stopReason == JobParameters.STOP_REASON_USER
        return PartUploader.of(this).onStop(params) && !isByClimber
    }
}
