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
import android.util.Log
import com.boardsesh.backgroundwork.WorkCard
import com.boardsesh.backgroundwork.WorkChannels
import com.boardsesh.backgroundwork.WorkHub
import com.boardsesh.backgroundwork.WorkNotification
import com.boardsesh.backgroundwork.WorkProgress
import java.io.File
import java.util.concurrent.ConcurrentHashMap

private const val TAG = "PartUpload"
/** Our jobs' own namespace from Android 14 on. Before that the numbers have to be ours alone. */
private const val JOB_NAMESPACE = "boardsesh.part-uploads"
private const val FIRST_JOB_ID = 945_500
/** A job doesn't sit out a longer pause than this: it ends, and the system starts it again later. */
private const val LONGEST_WAIT_MS = 60_000L
/** Android takes only so many changes to a notification. */
private const val SHOW_EVERY_MS = 1_000L

/**
 * The app's one uploader, and what the phone lets it do. It outlives the module: the system can start the process for a
 * job with no JavaScript there.
 *
 * One job per kind of network. On Android 14 and later it is a user-initiated data transfer, which the system runs at
 * once and for as long as it takes. It takes one only while the app is on screen. Otherwise, and before Android 14, it
 * is an ordinary job, which gets about ten minutes at a time.
 */
internal class PartUploader private constructor(private val context: Context) : UploadHost {
    private class Running(val service: JobService, val params: JobParameters)

    private val thread = HandlerThread("part-uploads").apply { start() }
    private val handler = Handler(thread.looper)
    private val lookAgain = Runnable { uploads.lookAgain() }
    private val running = ConcurrentHashMap<UploadNetwork, Running>()
    private val scheduled = ConcurrentHashMap.newKeySet<UploadNetwork>()
    private val lastShown = ConcurrentHashMap<UploadNetwork, Long>()
    private val transport = HttpParts(context) { wanted ->
        // A job for Wi-Fi is good for both.
        val job = running[wanted] ?: running[UploadNetwork.UNMETERED]
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) job?.params?.network else null
    }
    val uploads = PartUploads(LedgerFiles(File(context.noBackupFilesDir, "video-upload")), transport, this)

    /** JavaScript's ear. */
    @Volatile var tell: ((String) -> Unit)? = null

    init {
        transport.uploads = uploads
    }

    /** With the app on screen a new job can be a user-initiated one, whatever became of the last. */
    fun climberIsBack() {
        scheduled.clear()
        uploads.climberIsBack()
    }

    // From the job service, on the main thread

    fun onStart(service: JobService, params: JobParameters): Boolean {
        val network = networkOf(params.jobId) ?: return false
        scheduled.remove(network)
        // The system wants the notification at once.
        val card = uploads.card(network) ?: return false
        running[network] = Running(service, params)
        show(network, card)
        handler.post(lookAgain)
        return true
    }

    fun onStop(params: JobParameters): Boolean {
        val network = networkOf(params.jobId) ?: return false
        running.remove(network)
        val isUnfinished = uploads.jobStopped(network)
        if (isUnfinished) scheduled.add(network)
        return isUnfinished
    }

    // UploadHost

    override fun now(): Long = System.currentTimeMillis()

    override fun maySend(network: UploadNetwork): Boolean =
        running.containsKey(network) || WorkHub.isRunning || isOnScreen()

    override fun isCovered(network: UploadNetwork): Boolean = running.containsKey(network) || network in scheduled

    override fun plan(network: UploadNetwork, nextGoIn: Long?) {
        when {
            nextGoIn == null -> {
                finish(network, isUnfinished = false)
                // Also one from an earlier process.
                safely("cancel") { scheduler()?.cancel(idOf(network)) }
                scheduled.remove(network)
            }
            nextGoIn > LONGEST_WAIT_MS && running.containsKey(network) -> finish(network, isUnfinished = true)
            // Without a job and off screen, one that waits is left alone: a new one could only be worse.
            !isCovered(network) && maySend(network) && schedule(network) -> scheduled.add(network)
        }
    }

    override fun wakeIn(milliseconds: Long) {
        handler.removeCallbacks(lookAgain)
        handler.postDelayed(lookAgain, milliseconds)
    }

    override fun onChange(postId: String) {
        tell?.invoke(postId)
        for (network in running.keys) {
            val now = now()
            if (now - (lastShown[network] ?: 0) < SHOW_EVERY_MS) continue
            uploads.card(network)?.let { show(network, it) }
        }
    }

    private fun finish(network: UploadNetwork, isUnfinished: Boolean) {
        val job = running.remove(network) ?: return
        if (isUnfinished) scheduled.add(network)
        safely("finish") { job.service.jobFinished(job.params, isUnfinished) }
    }

    /** Below Android 14 a job shows nothing: the system lets only later ones carry a notification. */
    private fun show(network: UploadNetwork, card: Pair<UploadWords, Double>) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return
        val job = running[network] ?: return
        lastShown[network] = now()
        val (words, fraction) = card
        safely("notification") {
            WorkChannels.ensureProgress(context, words.channel)
            val shown = WorkCard(words.title, words.subtitle, words.tapUrl)
            WorkNotification.showUpload(job.service, job.params, shown, (fraction * WorkProgress.TOTAL).toInt())
        }
    }

    private fun schedule(network: UploadNetwork): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && isOnScreen()) {
            if (schedule(network, isUserInitiated = true)) return true
        }
        return schedule(network, isUserInitiated = false)
    }

    // RECEIVE_BOOT_COMPLETED comes with expo-notifications; `isKept` looks before it is relied on.
    @SuppressLint("MissingPermission")
    private fun schedule(network: UploadNetwork, isUserInitiated: Boolean): Boolean = safely("job") {
        val service = ComponentName(context, UploadJobService::class.java)
        val type = if (network == UploadNetwork.ANY) JobInfo.NETWORK_TYPE_ANY else JobInfo.NETWORK_TYPE_UNMETERED
        val job = JobInfo.Builder(idOf(network), service)
            .setRequiredNetworkType(type)
            .setBackoffCriteria(LONGEST_WAIT_MS, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
            .setPersisted(isKept())
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            job.setEstimatedNetworkBytes(0, uploads.bytesLeft(network))
        }
        if (isUserInitiated && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) job.setUserInitiated(true)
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

    private fun idOf(network: UploadNetwork) = FIRST_JOB_ID + network.ordinal
    private fun networkOf(id: Int) = UploadNetwork.entries.getOrNull(id - FIRST_JOB_ID)

    companion object {
        @SuppressLint("StaticFieldLeak")
        @Volatile private var only: PartUploader? = null

        /** Holds the application's context, which lives as long as the process. */
        fun of(context: Context): PartUploader = only ?: synchronized(this) {
            only ?: PartUploader(context.applicationContext).also { only = it }
        }
    }
}
