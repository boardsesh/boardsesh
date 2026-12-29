package com.boardsesh.backgroundwork.upload

import android.Manifest
import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.net.Network
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.util.Log
import com.boardsesh.backgroundwork.WorkCard
import com.boardsesh.backgroundwork.WorkChannels
import com.boardsesh.backgroundwork.WorkHub
import com.boardsesh.backgroundwork.WorkNotification
import com.boardsesh.backgroundwork.WorkProgress
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

private const val TAG = "PartUpload"
/** Our jobs' own namespace from Android 14 on. */
private const val JOB_NAMESPACE = "boardsesh.part-uploads"
/** Android takes only so many changes to a notification. */
private const val SHOW_EVERY_MS = 1_000L
/** The shortest that Android takes. */
private const val SHORTEST_BACKOFF_MS = 10_000L

/**
 * The app's one uploader, and what the phone lets it do. It outlives the module: the system can start the process for a
 * job with no JavaScript there.
 *
 * One job per kind of network (`UploadJobs`). On Android 14 and later it is a user-initiated data transfer, which the
 * system runs at once and for as long as it takes. It takes one only while the app is on screen. Otherwise, and before
 * Android 14, it is an ordinary job, which gets about ten minutes at a time.
 *
 * The main thread only passes things on to `handler`: a ledger that is being written would hold it up.
 */
internal class PartUploader private constructor(private val context: Context) : UploadHost, JobSystem<PartUploader.Running> {
    class Running(val service: JobService, val params: JobParameters)

    private val thread = HandlerThread("part-uploads").apply { start() }
    private val handler = Handler(thread.looper)
    private val lookAgain = Runnable { uploads.lookAgain() }
    private val isShowPlanned = AtomicBoolean()
    private val showAll = Runnable {
        isShowPlanned.set(false)
        jobs.runningNetworks.forEach(::show)
    }
    private val jobs = UploadJobs(this)
    private val transport = HttpParts(context) { wanted ->
        // A job for Wi-Fi is good for both.
        val job = jobs.running(wanted) ?: jobs.running(UploadNetwork.UNMETERED)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) job?.params?.network else null
    }
    val uploads = PartUploads(LedgerFiles(File(context.noBackupFilesDir, "video-upload")), transport, this)

    /** JavaScript's ear. */
    @Volatile var tell: ((String) -> Unit)? = null

    init {
        transport.uploads = uploads
    }

    fun climberIsBack() {
        handler.post {
            jobs.climberIsBack()
            uploads.climberIsBack()
        }
    }

    // From the job service, on the main thread

    fun onStart(service: JobService, params: JobParameters): Boolean {
        val isUserInitiated =
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && params.isUserInitiatedJob
        if (!jobs.started(params.jobId, Running(service, params), isUserInitiated)) return false
        // The system wants the notification at once. With nothing left to send, looking again ends the job.
        handler.postAtFrontOfQueue(showAll)
        handler.post(lookAgain)
        return true
    }

    fun onStop(params: JobParameters, isByClimber: Boolean): Boolean {
        val runsAgain = jobs.stopped(params.jobId, isByClimber)
        handler.post { uploads.jobStopped() }
        return runsAgain
    }

    // UploadHost

    override fun now(): Long = System.currentTimeMillis()
    override fun elapsed(): Long = SystemClock.elapsedRealtime()
    override fun maySend(network: UploadNetwork): Boolean = jobs.maySend(network)
    override fun isCovered(network: UploadNetwork): Boolean = jobs.isCovered(network)
    override fun plan(network: UploadNetwork, nextGoIn: Long?) = jobs.plan(network, nextGoIn)

    override fun wakeIn(milliseconds: Long) {
        handler.removeCallbacks(lookAgain)
        handler.postDelayed(lookAgain, milliseconds)
    }

    /** Called while the uploads are busy, so the notification is for later. */
    override fun onChange(postId: String) {
        tell?.invoke(postId)
        if (jobs.runningNetworks.isNotEmpty() && isShowPlanned.compareAndSet(false, true)) {
            handler.postDelayed(showAll, SHOW_EVERY_MS)
        }
    }

    /** Below Android 14 a job shows nothing: the system lets only later ones carry a notification. */
    private fun show(network: UploadNetwork) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return
        val job = jobs.running(network) ?: return
        val (words, fraction) = uploads.card(network) ?: return
        safely("notification") {
            WorkChannels.ensureProgress(context, words.channel)
            val shown = WorkCard(words.title, words.subtitle, words.tapUrl)
            WorkNotification.showUpload(job.service, job.params, shown, (fraction * WorkProgress.TOTAL).toInt())
        }
    }

    // JobSystem

    override fun isAwake(): Boolean = WorkHub.isRunning || isOnScreen()

    override fun takesUserInitiated(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && isOnScreen()

    override fun cancel(id: Int) {
        safely("cancel") { scheduler()?.cancel(id) }
    }

    override fun finish(job: Running, runAgain: Boolean) {
        safely("finish") { job.service.jobFinished(job.params, runAgain) }
    }

    // RECEIVE_BOOT_COMPLETED comes with expo-notifications; `isKept` looks before it is relied on.
    @SuppressLint("MissingPermission")
    override fun schedule(id: Int, network: UploadNetwork, isUserInitiated: Boolean, startsIn: Long): Boolean = safely("job") {
        val service = ComponentName(context, UploadJobService::class.java)
        val type = if (network == UploadNetwork.ANY) JobInfo.NETWORK_TYPE_ANY else JobInfo.NETWORK_TYPE_UNMETERED
        val job = JobInfo.Builder(id, service).setRequiredNetworkType(type).setPersisted(isKept())
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            job.setEstimatedNetworkBytes(0, uploads.bytesLeft(network))
        }
        if (isUserInitiated && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            job.setUserInitiated(true).setBackoffCriteria(UploadJobs.LONGEST_WAIT_MS, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
        } else {
            // Only after the system itself stopped it, such as after its ten minutes. Then it goes on soon.
            job.setBackoffCriteria(SHORTEST_BACKOFF_MS, JobInfo.BACKOFF_POLICY_LINEAR)
            if (startsIn > 0) job.setMinimumLatency(startsIn)
        }
        scheduler()?.schedule(job.build()) == JobScheduler.RESULT_SUCCESS
    }

    /** Whether a job may outlive a restart of the phone. */
    private fun isKept() = context.checkSelfPermission(Manifest.permission.RECEIVE_BOOT_COMPLETED) ==
        PackageManager.PERMISSION_GRANTED

    private fun isOnScreen(): Boolean {
        val process = ActivityManager.RunningAppProcessInfo()
        ActivityManager.getMyMemoryState(process)
        return process.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
    }

    private fun scheduler(): JobScheduler? {
        val system = context.getSystemService(JobScheduler::class.java) ?: return null
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) system.forNamespace(JOB_NAMESPACE) else system
    }

    /** False when the system said no. Only the kind of error is written down. */
    private fun safely(what: String, work: () -> Any?): Boolean = try {
        work() != false
    } catch (error: RuntimeException) {
        Log.w(TAG, "No $what: ${error.javaClass.simpleName}")
        false
    }

    companion object {
        @SuppressLint("StaticFieldLeak")
        @Volatile private var only: PartUploader? = null

        /** Holds the application's context, which lives as long as the process. */
        fun of(context: Context): PartUploader = only ?: synchronized(this) {
            only ?: PartUploader(context.applicationContext).also { only = it }
        }
    }
}
