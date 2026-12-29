package com.boardsesh.backgroundwork

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.annotation.RequiresApi
import expo.modules.kotlin.Promise
import java.lang.ref.WeakReference

private const val TAG = "BackgroundWork"
/** The system starts a user-initiated job at once when it can. One that hasn't started by then is taken back. */
private const val START_TIMEOUT_MS = 5_000L
/**
 * How long JavaScript has to save how far it got after the system stopped the job. The job is over by then (`onStopJob`
 * returns at once): its network is gone and the process may be frozen or ended, so listeners may only write to the phone.
 * Half a second, the same as on iOS, so work has one rule to follow. Unmeasured: how long the process really has.
 */
private const val FLUSH_WINDOW_MS = 500L
/** Our jobs' own namespace, so their ids never meet the ids of WorkManager or expo-notifications. */
private const val JOB_NAMESPACE = "boardsesh.background-work"
/** What any network can move soon, so a large post is not held back for a better one (`setMinimumNetworkChunkBytes`). */
private const val SMALLEST_CHUNK_BYTES = 1L shl 20

/** A job the system started, with what it needs to show its notification and to say it is done. */
internal class RunningJob(val service: JobService, val params: JobParameters) {
    /** What keeps JavaScript's timers going while it runs. Main thread only. */
    var timers: JsTimers.Held? = null
}

/**
 * Where the module and the job service meet. There is one of each per process, and the system creates the service on
 * its own, so they find each other here. The ledger decides; this only carries out what it says, outside the lock.
 */
internal object WorkHub {
    private val lock = Any()
    private val main = Handler(Looper.getMainLooper())

    /** Guarded by `lock`. Numbered from the clock: see `WorkLedger`. */
    private val ledger = WorkLedger<RunningJob>(firstId = ((System.currentTimeMillis() / 1000) % 1_000_000_000).toInt())

    /** Guarded by `lock`. Who waits for each job to start. */
    private val waiters = mutableMapOf<Int, MutableList<Promise>>()
    @Volatile private var module = WeakReference<BackgroundWorkModule>(null)

    val isRunning: Boolean
        get() = synchronized(lock) { ledger.isRunning }

    fun attach(owner: BackgroundWorkModule) {
        module = WeakReference(owner)
    }

    fun detach(owner: BackgroundWorkModule) {
        if (module.get() === owner) module = WeakReference(null)
    }

    fun isAvailable(context: Context): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && scheduler(context)?.canRunUserInitiatedJobs() == true

    /**
     * A job the system still holds from a process that died would start this app again only to be turned down. Not
     * while one of this process's own is asked for or runs.
     */
    fun cancelLeftovers(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return
        if (!synchronized(lock) { ledger.isIdle }) return
        safely("leftovers") { scheduler(context)?.cancelAll() }
    }

    /** `totalBytes` is what the job sends, below 0 while nobody knows yet. */
    fun begin(context: Context, card: WorkCard, channel: String?, totalBytes: Long, promise: Promise) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return promise.resolve(0)
        // The promise joins the waiters in the same breath as the ledger moves, so no answer can slip between.
        val (step, effects) = synchronized(lock) {
            val begun = ledger.begin(card)
            when (val asked = begun.first) {
                is WorkLedger.Begin.Schedule -> waiters.getOrPut(asked.id) { mutableListOf() }.add(promise)
                is WorkLedger.Begin.Wait -> waiters.getOrPut(asked.id) { mutableListOf() }.add(promise)
                is WorkLedger.Begin.Running -> Unit
            }
            begun
        }
        perform(context, effects)
        when (step) {
            is WorkLedger.Begin.Running -> promise.resolve(step.id)
            is WorkLedger.Begin.Wait -> Unit
            is WorkLedger.Begin.Schedule -> schedule(context, step.id, channel, totalBytes)
        }
    }

    /** `sentBytes` below 0 says nothing new about the bytes. */
    fun update(context: Context, fraction: Double, card: WorkCard, totalBytes: Long, sentBytes: Long) {
        val effects = synchronized(lock) {
            val shown = ledger.update(fraction, card)
            if (sentBytes < 0) shown else shown + ledger.transferred(totalBytes, sentBytes)
        }
        perform(context, effects)
    }

    fun end(context: Context) {
        perform(context, synchronized(lock) { ledger.end() })
    }

    /** From `onStartJob`, on the main thread. */
    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    fun onStart(service: JobService, params: JobParameters): Boolean {
        val start = synchronized(lock) { ledger.launched(params.jobId, RunningJob(service, params)) }
        perform(service, start.effects)
        return start.keep
    }

    /** From `onStopJob`, on the main thread. The system ends the job; it is not asked to run it again. */
    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    fun onStop(service: JobService, params: JobParameters) {
        val reason = StopReason.of(params.stopReason, isHot(service))
        // The application's context: it is used again after the service is gone.
        perform(service.applicationContext, synchronized(lock) { ledger.expired(params.jobId, reason) })
    }

    /** JavaScript has saved how far it got, or its moment is up. */
    fun flushed(context: Context, id: Int) {
        perform(context, synchronized(lock) { ledger.flushed(id) })
    }

    /** A tap on the notification's button. JavaScript decides what it does; a job that ended meanwhile hears nothing. */
    fun onAction(id: Int, kind: ActionKind) {
        if (synchronized(lock) { ledger.isRunning(id) }) module.get()?.tellAction(id, kind)
    }

    /** From this level on JobScheduler stops user-initiated jobs for heat. */
    @RequiresApi(Build.VERSION_CODES.Q)
    private fun isHot(context: Context): Boolean {
        val power = context.getSystemService(PowerManager::class.java) ?: return false
        return power.currentThermalStatus >= PowerManager.THERMAL_STATUS_SEVERE
    }

    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    private fun schedule(context: Context, id: Int, channelName: String?, totalBytes: Long) {
        val isScheduled = try {
            WorkChannels.ensureProgress(context, channelName)
            val builder = JobInfo.Builder(id, ComponentName(context, WorkJobService::class.java))
                .setUserInitiated(true)
                // Any network: whether mobile data may be spent is the queue's question, and it asks the climber.
                // Without one the job does not start at all: the system requires a network for this kind of job.
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                // Nothing comes down that counts. While a video is made ready its size is not known yet.
                .setEstimatedNetworkBytes(0, if (totalBytes >= 0) totalBytes else JobInfo.NETWORK_BYTES_UNKNOWN.toLong())
            if (totalBytes > 0) builder.setMinimumNetworkChunkBytes(minOf(totalBytes, SMALLEST_CHUNK_BYTES))
            val job = builder.build()
            scheduler(context)?.schedule(job) == JobScheduler.RESULT_SUCCESS
        } catch (error: RuntimeException) {
            // A SecurityException without the permission, an IllegalArgumentException without the service.
            Log.w(TAG, "The job was not scheduled: ${error.javaClass.simpleName}")
            false
        }
        if (!isScheduled) {
            return perform(context, synchronized(lock) { ledger.refused(id) })
        }
        main.postDelayed({ perform(context, synchronized(lock) { ledger.timedOut(id) }) }, START_TIMEOUT_MS)
    }

    private fun scheduler(context: Context): JobScheduler? {
        val system = context.getSystemService(JobScheduler::class.java) ?: return null
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) system.forNamespace(JOB_NAMESPACE) else system
    }

    /** Outside the lock: the system calls back on the main thread while the module's calls come on their own. */
    private fun perform(context: Context, effects: List<WorkLedger.Effect<RunningJob>>) {
        for (effect in effects) {
            when (effect) {
                // A job that ended meanwhile takes no notification: the system throws, or worse, posts one that stays.
                is WorkLedger.Effect.Show -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && isCurrent(effect.job)) {
                    safely("notification") { WorkNotification.show(effect.job, effect.card, effect.units) }
                }
                is WorkLedger.Effect.Transfer -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && isCurrent(effect.job)) {
                    safely("bytes") {
                        effect.job.service.updateEstimatedNetworkBytes(effect.job.params, 0, effect.total)
                        effect.job.service.updateTransferredNetworkBytes(effect.job.params, 0, effect.sent)
                    }
                }
                is WorkLedger.Effect.Hold -> onMain { hold(effect.job) }
                is WorkLedger.Effect.Finish -> {
                    onMain { release(effect.job) }
                    safely("finish") { effect.job.service.jobFinished(effect.job.params, false) }
                }
                is WorkLedger.Effect.Release -> onMain { release(effect.job) }
                is WorkLedger.Effect.Cancel -> scheduler(context)?.cancel(effect.id)
                is WorkLedger.Effect.Answer -> {
                    val promises = synchronized(lock) { waiters.remove(effect.id).orEmpty() }
                    promises.forEach { it.resolve(if (effect.begun) effect.id else 0) }
                }
                is WorkLedger.Effect.TellExpiring -> {
                    main.postDelayed({ flushed(context, effect.id) }, FLUSH_WINDOW_MS)
                    module.get()?.tellExpiring(effect.id, effect.reason)
                }
                is WorkLedger.Effect.TellExpired -> module.get()?.tellExpired(effect.id, effect.reason)
            }
        }
    }

    private fun isCurrent(job: RunningJob): Boolean = synchronized(lock) { ledger.isCurrent(job) }

    /** The system may have ended the job between the ledger's word and this call. */
    private fun safely(what: String, work: () -> Unit) {
        try {
            work()
        } catch (error: RuntimeException) {
            Log.w(TAG, "No $what for the job: ${error.javaClass.simpleName}")
        }
    }

    private fun hold(job: RunningJob) {
        job.timers = module.get()?.reactContext()?.let(JsTimers::hold)
    }

    private fun release(job: RunningJob) {
        job.timers?.let(JsTimers::release)
        job.timers = null
    }

    private fun onMain(work: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) work() else main.post(work)
    }
}
