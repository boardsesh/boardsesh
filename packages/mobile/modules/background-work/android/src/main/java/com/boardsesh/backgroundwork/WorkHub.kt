package com.boardsesh.backgroundwork

import android.app.ActivityManager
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
import android.os.SystemClock
import android.util.Log
import androidx.annotation.RequiresApi
import expo.modules.kotlin.Promise
import java.lang.ref.WeakReference

private const val TAG = "BackgroundWork"
/** The system starts a job or a service at once when it can. One that hasn't started by then is taken back. */
private const val START_TIMEOUT_MS = 5_000L
/**
 * How long JavaScript has to save how far it got after the system stopped the last keeper. A job is over by then
 * (`onStopJob` returns at once): its network is gone and the process may be frozen or ended, so listeners may only write
 * to the phone. A service whose time is up must be gone within a few seconds. Half a second, the same as on iOS, so work
 * has one rule to follow. Unmeasured: how long the process really has.
 */
private const val FLUSH_WINDOW_MS = 500L
/** After the activity resumes, until the system surely counts the app as in front (`isInFront`). Unmeasured. */
private const val FRONT_SETTLE_MS = 500L
/** Our jobs' own namespace, so their ids never meet the ids of WorkManager or expo-notifications. */
private const val JOB_NAMESPACE = "boardsesh.background-work"
/** What any network can move soon, so a large post is not held back for a better one (`setMinimumNetworkChunkBytes`). */
private const val SMALLEST_CHUNK_BYTES = 1L shl 20

/**
 * Where the module and the two services meet: the transfer job's and the foreground service. There is one of each per
 * process, and the system creates the services on its own, so they find each other here. The ledger decides which of
 * them runs and when one hands over to the other; this only carries out what it says, outside the lock.
 */
internal object WorkHub {
    private val lock = Any()
    private val main = Handler(Looper.getMainLooper())

    /** Guarded by `lock`. Numbered from the clock: see `WorkLedger`. */
    private val ledger = WorkLedger<Running>(firstId = ((System.currentTimeMillis() / 1000) % 1_000_000_000).toInt())

    /** Guarded by `lock`. Who waits for each task to start. */
    private val waiters = mutableMapOf<Int, MutableList<Promise>>()

    /** What the work sends in all, below 0 while nobody knows yet. A job is told when it is scheduled. */
    @Volatile private var totalBytes = WorkLedger.UNKNOWN_BYTES

    /** Of the service that runs now, or ran last: it hears every `update`. */
    @Volatile private var watch: ServiceWatch? = null

    /** Guarded by `lock`. What JavaScript was last told to look at. */
    private var toldKeepers = WorkLedger.Keepers(emptySet(), emptySet())
    @Volatile private var module = WeakReference<BackgroundWorkModule>(null)

    val isRunning: Boolean
        get() = synchronized(lock) { ledger.isRunning }

    /** Which of the two hold the task now, and which are on their way. */
    val keepers: WorkLedger.Keepers
        get() = synchronized(lock) { ledger.keepers }

    fun attach(owner: BackgroundWorkModule) {
        module = WeakReference(owner)
    }

    fun detach(owner: BackgroundWorkModule) {
        if (module.get() === owner) module = WeakReference(null)
    }

    /** The transfer job, which needs a network. */
    fun isAvailable(context: Context): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && scheduler(context)?.canRunUserInitiatedJobs() == true

    /**
     * The foreground service, on every Android version. Not when the climber restricted the app's battery use:
     * Android then limits what it may do in the background, and work must not be promised to go on.
     */
    fun isLocalAvailable(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.P ||
            context.getSystemService(ActivityManager::class.java)?.isBackgroundRestricted != true

    /**
     * A job the system still holds from a process that died would start this app again only to be turned down. Not
     * while one of this process's own is asked for or runs.
     */
    fun cancelLeftovers(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return
        if (!synchronized(lock) { ledger.isIdle }) return
        safely("leftovers") { scheduler(context)?.cancelAll() }
    }

    /** `totalBytes` is what the work sends, below 0 while nobody knows yet. */
    fun begin(context: Context, card: WorkCard, needs: Set<WorkNeed>, channel: String?, totalBytes: Long, promise: Promise) {
        this.totalBytes = totalBytes
        // Before anything starts: a notification without its channel is not shown.
        safely("channel") { WorkChannels.ensureProgress(context, channel) }
        // The promise joins the waiters in the same breath as the ledger moves, so no answer can slip between.
        val (begin, effects) = synchronized(lock) {
            ledger.begin(card, needs).also { (begun) ->
                if (!begun.isRunning) waiters.getOrPut(begun.id) { mutableListOf() }.add(promise)
            }
        }
        perform(context, effects)
        if (begin.isRunning) promise.resolve(begin.id)
    }

    /** `sentBytes` below 0 says nothing new about the bytes. */
    fun update(context: Context, fraction: Double, card: WorkCard, needs: Set<WorkNeed>, totalBytes: Long, sentBytes: Long) {
        if (sentBytes >= 0) this.totalBytes = totalBytes
        watch?.heard(SystemClock.elapsedRealtime())
        val effects = synchronized(lock) {
            val shown = ledger.update(fraction, card, needs)
            if (sentBytes < 0) shown else shown + ledger.transferred(totalBytes, sentBytes)
        }
        perform(context, effects)
    }

    fun retry(context: Context) {
        perform(context, synchronized(lock) { ledger.retry() })
    }

    /** The app came to the front. What the system refused or stopped while it was away can start again now. */
    fun onFront(context: Context) {
        main.postDelayed(
            { if (isInFront()) perform(context, synchronized(lock) { ledger.cameToFront(SystemClock.elapsedRealtime()) }) },
            FRONT_SETTLE_MS,
        )
    }

    fun end(context: Context) {
        perform(context, synchronized(lock) { ledger.end() })
    }

    /** From `onStartJob`, on the main thread. */
    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    fun onStart(service: JobService, params: JobParameters): Boolean {
        val start = synchronized(lock) { ledger.launched(Keeper.JOB, params.jobId, RunningJob(service, params)) }
        perform(service.applicationContext, start.effects)
        return start.keep
    }

    /** From `onStopJob`, on the main thread. The system ends the job; it is not asked to run it again. */
    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    fun onStop(service: JobService, params: JobParameters) {
        val reason = StopReason.of(params.stopReason, isHot(service))
        // The application's context: it is used again after the service is gone.
        perform(service.applicationContext, synchronized(lock) { ledger.expired(Keeper.JOB, params.jobId, reason) })
    }

    /**
     * From `onStartCommand`, on the main thread. The service shows its notification first, whether or not anyone still
     * waits for it: the system ends an app that starts a foreground service and doesn't. Only then does it count.
     */
    fun onServiceStart(service: WorkForegroundService, startId: Int, ticket: Int) {
        val context = service.applicationContext
        val shown = synchronized(lock) { ledger.shown }
        val types = ServiceTypes.of(shown.needs, Build.VERSION.SDK_INT)
        val running = RunningService(service, startId, ticket, ServiceWatch(SystemClock.elapsedRealtime()), types)
        val isPromoted = service.promote(WorkNotification.build(service, shown), types)
        val (start, isHeld) = synchronized(lock) {
            val start = if (isPromoted) {
                ledger.launched(Keeper.SERVICE, ticket, running)
            } else {
                WorkLedger.Start(keep = false, effects = ledger.refused(Keeper.SERVICE, ticket))
            }
            start to ledger.isHeld
        }
        if (start.keep) {
            service.stayAwake()
            watch = running.watch
            watchOver(context, running)
        }
        perform(context, start.effects)
        if (!start.keep) service.stop(startId, keepsCard = isHeld)
    }

    /** The service's time is up, or the system took it away. Nothing when the app ended it itself. */
    fun onServiceStop(service: WorkForegroundService, ticket: Int) {
        val effects = synchronized(lock) { ledger.expired(Keeper.SERVICE, ticket, StopReason.SYSTEM) }
        perform(service.applicationContext, effects)
    }

    /**
     * Stops a service that heard nothing for too long or ran too long, just as the system does on Android 15. The
     * handler's clock stands still while the phone sleeps, but the service's wake lock keeps it awake.
     */
    private fun watchOver(context: Context, running: RunningService) {
        if (!isCurrent(running)) return
        val left = running.watch.left(SystemClock.elapsedRealtime())
        if (left > 0) {
            main.postDelayed({ watchOver(context, running) }, left)
        } else {
            Log.w(TAG, "The service is stopped: nothing heard for too long, or six hours are up")
            onServiceStop(running.service, running.ticket)
        }
    }

    /** JavaScript has saved how far it got, or its moment is up. */
    fun flushed(context: Context, id: Int) {
        perform(context, synchronized(lock) { ledger.flushed(id) })
    }

    /** A tap on the notification's button. JavaScript decides what it does; a task that ended meanwhile hears nothing. */
    fun onAction(id: Int, kind: ActionKind) {
        if (synchronized(lock) { ledger.isRunning(id) }) module.get()?.tellAction(id, kind)
    }

    /** From this level on JobScheduler stops user-initiated jobs for heat. */
    @RequiresApi(Build.VERSION_CODES.Q)
    private fun isHot(context: Context): Boolean {
        val power = context.getSystemService(PowerManager::class.java) ?: return false
        return power.currentThermalStatus >= PowerManager.THERMAL_STATUS_SEVERE
    }

    private fun ask(context: Context, keeper: Keeper, ticket: Int) {
        val isAsked = try {
            when (keeper) {
                Keeper.JOB -> Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
                    isAvailable(context) && schedule(context, ticket)
                Keeper.SERVICE -> (isLocalAvailable(context) && isInFront())
                    .also { if (it) WorkForegroundService.start(context, ticket) }
            }
        } catch (error: RuntimeException) {
            // The job: a SecurityException without the permission, an IllegalArgumentException without the service.
            // The service: a ForegroundServiceStartNotAllowedException when the app just left the screen.
            Log.w(TAG, "The $keeper was not started: ${error.javaClass.simpleName}")
            false
        }
        if (!isAsked) {
            return perform(context, synchronized(lock) { ledger.refused(keeper, ticket) })
        }
        main.postDelayed({ perform(context, synchronized(lock) { ledger.timedOut(keeper, ticket) }) }, START_TIMEOUT_MS)
    }

    /**
     * The app is on screen. Android 12 and later refuse a foreground service otherwise; older ones would allow it, but
     * the work is the climber's to start, so the rule is the same everywhere. An app that only runs its board session's
     * service counts as less than this.
     */
    private fun isInFront(): Boolean {
        val process = ActivityManager.RunningAppProcessInfo()
        ActivityManager.getMyMemoryState(process)
        return process.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
    }

    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    private fun schedule(context: Context, ticket: Int): Boolean {
        val bytes = totalBytes
        val builder = JobInfo.Builder(ticket, ComponentName(context, WorkJobService::class.java))
            .setUserInitiated(true)
            // Any network: whether mobile data may be spent is the queue's question, and it asks the climber.
            // Without one the job does not start at all: the system requires a network for this kind of job.
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            // Nothing comes down that counts. While a video is made ready its size is not known yet.
            .setEstimatedNetworkBytes(0, if (bytes >= 0) bytes else JobInfo.NETWORK_BYTES_UNKNOWN.toLong())
        if (bytes > 0) builder.setMinimumNetworkChunkBytes(minOf(bytes, SMALLEST_CHUNK_BYTES))
        return scheduler(context)?.schedule(builder.build()) == JobScheduler.RESULT_SUCCESS
    }

    private fun scheduler(context: Context): JobScheduler? {
        val system = context.getSystemService(JobScheduler::class.java) ?: return null
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) system.forNamespace(JOB_NAMESPACE) else system
    }

    /** Outside the lock: the system calls back on the main thread while the module's calls come on their own. */
    private fun perform(context: Context, effects: List<WorkLedger.Effect<Running>>) {
        for (effect in effects) {
            when (effect) {
                is WorkLedger.Effect.Ask -> ask(context, effect.keeper, effect.ticket)
                // One that ended meanwhile takes no notification: the system throws, or worse, posts one that stays.
                is WorkLedger.Effect.Show -> if (isCurrent(effect.job)) {
                    safely("notification") { show(context, effect.job, effect.shown, effect.isShared) }
                    clearOrphan(context)
                }
                is WorkLedger.Effect.Transfer -> (effect.job as? RunningJob)?.takeIf(::isCurrent)?.let { job ->
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                        safely("bytes") {
                            job.service.updateEstimatedNetworkBytes(job.params, 0, effect.total)
                            job.service.updateTransferredNetworkBytes(job.params, 0, effect.sent)
                        }
                    }
                }
                is WorkLedger.Effect.Hold -> onMain { hold(effect.job) }
                is WorkLedger.Effect.Finish -> {
                    release(effect.job, effect.keepsCard)
                    (effect.job as? RunningJob)?.let { job -> safely("finish") { job.service.jobFinished(job.params, false) } }
                }
                is WorkLedger.Effect.Release -> release(effect.job, effect.keepsCard)
                // A service can't be taken back: it is turned away when it starts (`onServiceStart`).
                is WorkLedger.Effect.Cancel -> if (effect.keeper == Keeper.JOB) scheduler(context)?.cancel(effect.ticket)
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
        tellKeepers()
    }

    private fun tellKeepers() {
        val isOther = synchronized(lock) {
            val now = ledger.keepers
            (now != toldKeepers).also { toldKeepers = now }
        }
        if (isOther) module.get()?.tellKeepers()
    }

    /**
     * The last keeper can end between the look at `isCurrent` and the post, from another thread. The notification then
     * belongs to nothing and would stay for good, so it goes if nothing holds the task by now.
     */
    private fun clearOrphan(context: Context) {
        if (!synchronized(lock) { ledger.isHeld }) safely("notification to clear") { WorkNotification.cancel(context) }
    }

    private fun isCurrent(job: Running): Boolean = synchronized(lock) { ledger.isCurrent(job) }

    /**
     * The job and the service post under one id, so the climber sees one notification. The service posts new words the
     * plain way: calling `startForeground` again from the background can be refused. Only another kind of service needs
     * that call, so it waits for the app to be in front, and until then the service keeps the kinds it has.
     */
    private fun show(context: Context, job: Running, shown: WorkLedger.Shown, isShared: Boolean) {
        val notification = WorkNotification.build(context, shown)
        when (job) {
            is RunningJob -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                WorkNotification.show(job, notification, isShared)
            }
            is RunningService -> {
                val types = ServiceTypes.of(shown.needs, Build.VERSION.SDK_INT)
                if (types != job.types && isInFront() && job.service.promote(notification, types)) {
                    job.types = types
                } else {
                    WorkNotification.post(context, notification)
                }
            }
        }
    }

    /** The system may have ended it between the ledger's word and this call. */
    private fun safely(what: String, work: () -> Unit) {
        try {
            work()
        } catch (error: RuntimeException) {
            Log.w(TAG, "No $what for the work: ${error.javaClass.simpleName}")
        }
    }

    private fun hold(job: Running) {
        job.timers = module.get()?.reactContext()?.let(JsTimers::hold)
    }

    /** Lets JavaScript's timers stop, and ends the service. */
    private fun release(job: Running, keepsCard: Boolean) = onMain {
        job.timers?.let(JsTimers::release)
        job.timers = null
        if (job is RunningService) {
            job.service.stop(job.startId, keepsCard)
            clearOrphan(job.service.applicationContext)
        }
    }

    private fun onMain(work: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) work() else main.post(work)
    }
}
