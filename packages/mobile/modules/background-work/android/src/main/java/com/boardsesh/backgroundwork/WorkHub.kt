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
import android.util.Log
import androidx.annotation.RequiresApi
import expo.modules.kotlin.Promise
import java.lang.ref.WeakReference

private const val TAG = "BackgroundWork"
/** The system starts a user-initiated job at once when it can. One that hasn't started by then is taken back. */
private const val START_TIMEOUT_MS = 5_000L
/** Our jobs' own namespace, so their ids never meet the ids of WorkManager or expo-notifications. */
private const val JOB_NAMESPACE = "boardsesh.background-work"

/** A job the system started, with what it needs to show its notification and to say it is done. */
internal class PostingJob(val service: JobService, val params: JobParameters) {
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
    private val ledger = WorkLedger<PostingJob>(firstId = ((System.currentTimeMillis() / 1000) % 1_000_000_000).toInt())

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

    fun begin(context: Context, title: String, subtitle: String, promise: Promise) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return promise.resolve(0)
        // The promise joins the waiters in the same breath as the ledger moves, so no answer can slip between.
        val (step, effects) = synchronized(lock) {
            val begun = ledger.begin(title, subtitle)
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
            is WorkLedger.Begin.Schedule -> schedule(context, step.id, title)
        }
    }

    fun update(context: Context, fraction: Double, title: String?, subtitle: String?) {
        perform(context, synchronized(lock) { ledger.update(fraction, title, subtitle) })
    }

    fun end(context: Context) {
        perform(context, synchronized(lock) { ledger.end() })
    }

    /** From `onStartJob`, on the main thread. */
    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    fun onStart(service: JobService, params: JobParameters): Boolean {
        val start = synchronized(lock) { ledger.launched(params.jobId, PostingJob(service, params)) }
        perform(service, start.effects)
        return start.keep
    }

    /** From `onStopJob`, on the main thread. The system ends the job; it is not asked to run it again. */
    fun onStop(context: Context, params: JobParameters) {
        perform(context, synchronized(lock) { ledger.expired(params.jobId) })
    }

    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    private fun schedule(context: Context, id: Int, channelName: String) {
        val isScheduled = try {
            PostingCard.ensureChannel(context, channelName)
            val job = JobInfo.Builder(id, ComponentName(context, PostingJobService::class.java))
                .setUserInitiated(true)
                // Any network: whether mobile data may be spent is the queue's question, and it asks the climber.
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .build()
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
    private fun perform(context: Context, effects: List<WorkLedger.Effect<PostingJob>>) {
        for (effect in effects) {
            when (effect) {
                is WorkLedger.Effect.Show -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    PostingCard.show(effect.job, effect.title, effect.subtitle, effect.units)
                }
                is WorkLedger.Effect.Hold -> onMain { hold(effect.job) }
                is WorkLedger.Effect.Finish -> {
                    onMain { release(effect.job) }
                    effect.job.service.jobFinished(effect.job.params, false)
                }
                is WorkLedger.Effect.Release -> onMain { release(effect.job) }
                is WorkLedger.Effect.Cancel -> scheduler(context)?.cancel(effect.id)
                is WorkLedger.Effect.Answer -> {
                    val promises = synchronized(lock) { waiters.remove(effect.id).orEmpty() }
                    promises.forEach { it.resolve(if (effect.begun) effect.id else 0) }
                }
                is WorkLedger.Effect.TellExpired -> module.get()?.tellExpired(effect.id)
            }
        }
    }

    private fun hold(job: PostingJob) {
        job.timers = module.get()?.reactContext()?.let(JsTimers::hold)
    }

    private fun release(job: PostingJob) {
        job.timers?.let(JsTimers::release)
        job.timers = null
    }

    private fun onMain(work: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) work() else main.post(work)
    }
}
