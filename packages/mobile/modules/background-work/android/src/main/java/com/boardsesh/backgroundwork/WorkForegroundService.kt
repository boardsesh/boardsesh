package com.boardsesh.backgroundwork

import android.app.Notification
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log

private const val TAG = "BackgroundWork"
private const val WAKE_LOCK_TAG = "Boardsesh:BackgroundWork"
/** The system gives the service six hours in the background, so nothing holds the processor longer than that. */
private const val WAKE_LOCK_MS = 6 * 60 * 60 * 1_000L

/**
 * The foreground service that keeps the app running for work on the phone itself: unpacking a catalogue, cutting or
 * exporting a video, running a model. Unlike the transfer job it needs no network and runs on every Android version.
 * Like the job it does no work of its own (`WorkHub`, `JsTimers`). Declared in the manifest, with the two kinds it can
 * be, by `plugins/with-background-work.js`.
 *
 * It starts only from the climber's tap, with the app in front. Swiping the app away from Recents leaves it running,
 * as it does the job. When the process dies nothing starts it again: the work was in that process, and the app picks
 * it up when the climber is back.
 */
class WorkForegroundService : Service() {
    /** Main thread only. An older start must not end a newer one. */
    private var lastStartId = 0

    /** What the ledger knows the last start by. */
    internal var ticket = 0
        private set
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStartId = startId
        // Always calls `promote`, even for a start nobody waits for any more: the system ends an app that was let
        // start a foreground service and then shows no notification.
        ticket = intent?.getIntExtra(EXTRA_TICKET, 0) ?: 0
        WorkHub.onServiceStart(this, startId, ticket)
        return START_NOT_STICKY
    }

    /**
     * Android 15 and later: the six hours are up. The system throws unless the service stops within a few seconds.
     * JavaScript has half a second to save and `stop` follows, whatever JavaScript does (`WorkHub.FLUSH_WINDOW_MS`).
     */
    override fun onTimeout(startId: Int, fgsType: Int) {
        WorkHub.onServiceStop(this)
    }

    /** Also when the system takes the service away by itself. After an end of our own there is nothing left to tell. */
    override fun onDestroy() {
        WorkHub.onServiceStop(this)
        letSleep()
        super.onDestroy()
    }

    /** False when the system says no: the app left the screen meanwhile, or the kind of service isn't allowed. */
    internal fun promote(notification: Notification, types: Int): Boolean =
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(WorkNotification.ID, notification, types)
            } else {
                startForeground(WorkNotification.ID, notification)
            }
            true
        } catch (error: RuntimeException) {
            // ForegroundServiceStartNotAllowedException, or a SecurityException without the kind's permission.
            Log.w(TAG, "Not a foreground service: ${error.javaClass.simpleName}")
            false
        }

    /**
     * A foreground service keeps the process, not the processor: with the screen off the phone would sleep in the
     * middle of a cut. The system holds a wake lock for a job by itself; here it is ours to hold.
     */
    internal fun stayAwake() {
        val lock = wakeLock ?: getSystemService(PowerManager::class.java)
            ?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG)
            ?.apply { setReferenceCounted(false) }
            ?: return
        wakeLock = lock
        lock.acquire(WAKE_LOCK_MS)
    }

    /** Ends what this start began. `keepsCard`: the transfer job goes on with the same notification. */
    internal fun stop(startId: Int, keepsCard: Boolean) {
        // A newer start runs in this same service: it is not this one's to end.
        if (startId != lastStartId) return
        letSleep()
        if (keepsCard) stopForeground(STOP_FOREGROUND_DETACH)
        // Takes the notification along unless it was let go of. Does nothing when a newer start is on its way.
        stopSelf(startId)
    }

    private fun letSleep() {
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
    }

    companion object {
        private const val EXTRA_TICKET = "ticket"

        /** Throws when the system doesn't allow it, as it does with the app in the background. */
        internal fun start(context: Context, ticket: Int) {
            val intent = Intent(context, WorkForegroundService::class.java).putExtra(EXTRA_TICKET, ticket)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
        }
    }
}
